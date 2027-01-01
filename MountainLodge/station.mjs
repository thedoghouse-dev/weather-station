import {DatabaseSync} from 'node:sqlite';
import {deflateRawSync,inflateRawSync} from 'node:zlib';
import {readFileSync,writeFileSync,appendFileSync,renameSync} from 'node:fs';

export const day=86400000;
// Magnus approximation over liquid water. Keep Fahrenheit at the API boundary.
export function dewPoint(f,rh){
  if(!Number.isFinite(f)||!Number.isFinite(rh)||rh<=0||rh>100)return null;
  const c=(f-32)*5/9;
  if(c<=-243.12)return null;
  if(rh===100)return f;
  const gamma=Math.log(rh/100)+17.62*c/(243.12+c);
  const dew=32+1.8*243.12*gamma/(17.62-gamma);
  return Number.isFinite(dew)?dew:null;
}
const minutes=n=>Number.isSafeInteger(n)&&n>=0;
function valid(f,rh,hpa){
  return [f,rh,hpa].every(Number.isFinite)&&rh>=0&&rh<=100&&hpa>0;
}

// Rows: [timestamp, degrees F, RH, hPa, freeze minutes, longest minutes].
// Indoor rows end at pressure. Imported feeds can have different timestamps.
export function station(host,path,role='indoor'){
  const outdoor=role==='outdoor';
  let stopped=false;
  let rows=[],live=null,storageOK=true,compactDay=-1;
  const start=Date.now();
  try{
    const lines=readFileSync(path,'utf8').split('\n');
    for(const [index,line] of lines.entries()){
      if(!line)continue;
      let row;
      try{row=JSON.parse(line)}catch(error){
        if(index===lines.length-1)break; // interrupted final append
        throw error;
      }
      if(!Array.isArray(row)||!Number.isSafeInteger(row[0])||row[0]>start+60000||
         (outdoor?row.length!==6:!valid(...row.slice(1))))throw Error('Invalid history row in '+path);
      if(row[0]>=start-30*day)rows.push(row);
    }
  }catch(e){if(e.code!=='ENOENT')throw e}

  // The indoor board sometimes takes several seconds just to establish TCP.
  // Keep the normal 4 s attempt and one recovery attempt inside a 15 s poll.
  const link={retries:0,recovered:0,failedPolls:0,lastError:null,lastErrorAt:null};
  async function read(timeout){
    const address=typeof host==='function'?host():host;
    const response=await fetch('http://'+address+'/readings',{signal:AbortSignal.timeout(timeout),redirect:'error'});
    if(!response.ok){
      await response.body?.cancel().catch(()=>{});
      throw Error('HTTP '+response.status);
    }
    return response.json();
  }
  function recordFailure(error){
    link.lastError=error?.name==='TimeoutError'?'timeout':
      error instanceof TypeError?'network':/^HTTP \d{3}$/.test(error?.message)?error.message:'invalid reading';
    link.lastErrorAt=Date.now();
  }
  async function poll(){
    let retried=false;
    try{
      let sample;
      try{sample=await read(4000)}
      catch(error){
        if(stopped||role!=='indoor'||!(error instanceof TypeError||error?.name==='TimeoutError'))throw error;
        recordFailure(error);
        link.retries++;
        retried=true;
        sample=await read(8000);
      }
      const {f,rh,hpa,freeze,longest}=sample??{};
      if(!valid(f,rh,hpa)||outdoor&&(!minutes(freeze)||!(longest===null||minutes(longest)))||
         role==='indoor'&&freeze!==undefined)throw Error('Unexpected sensor');
      if(stopped)return;
      if(retried)link.recovered++;
      const time=Date.now();
      live=outdoor?{time,f,rh,hpa,freeze,longest}:{time,f,rh,hpa};
      live.dewpoint=dewPoint(f,rh);
      if(time-(rows.at(-1)?.[0]??0)<59000)return;
      const row=[time,f,rh,hpa];
      if(outdoor)row.push(freeze,longest);
      rows.push(row);
      while(rows.length&&rows[0][0]<time-30*day)rows.shift();
      try{
        if(compactDay!==Math.floor(time/day)||!storageOK){
          writeFileSync(path+'.tmp',rows.map(r=>JSON.stringify(r)).join('\n')+'\n');
          renameSync(path+'.tmp',path);
          compactDay=Math.floor(time/day);
        }else appendFileSync(path,JSON.stringify(row)+'\n');
        storageOK=true;
      }catch(e){storageOK=false;console.warn('History write failed',path,e.code)}
    }catch(error){
      if(role==='indoor'){
        recordFailure(error);
        link.failedPolls++;
        // Only transport failures may reuse the previous sample. The live
        // getter expires it at its original timestamp. Never append it again.
        if(link.lastError==='network'||link.lastError==='timeout')return;
      }
      live=null;
    }
  }
  function points(index,since){
    if(index==='dewpoint'){
      const result=[];
      for(const [t,f,rh] of rows){
        if(t<since)continue;
        const value=dewPoint(f,rh);
        if(value!==null)result.push([t,value]);
      }
      return result;
    }
    return rows.filter(r=>r[0]>=since&&Number.isFinite(r[index])).map(r=>[r[0],r[index]]);
  }
  return {poll,points,stop(){stopped=true},get rows(){return rows},get storageOK(){return storageOK},
    get link(){return {...link}},
    get live(){return live&&Date.now()-live.time<45000?live:null}};
}

// Keep the long-term archive independent of the dashboard's rolling JSONL files.
// All timestamps are UTC epoch milliseconds and temperatures are Fahrenheit.
export function temperatureArchive(path){
 const retentionDays=400;
 let db,insert,latest,previous,save,seen,pruned=-1;
 const errors=new Set();
 function open(){
  if(db)return;
  const conn=new DatabaseSync(path);
  try{
   conn.exec(`
    CREATE TABLE IF NOT EXISTS actual(
     sensor TEXT NOT NULL, time INTEGER NOT NULL, f REAL NOT NULL, point TEXT,
     PRIMARY KEY(sensor,time)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS forecasts(
     point TEXT NOT NULL, kind TEXT NOT NULL, captured INTEGER NOT NULL, lastSeen INTEGER NOT NULL,
     issued INTEGER, generated INTEGER, grid TEXT NOT NULL, periods BLOB NOT NULL,
     PRIMARY KEY(point,kind,captured)
    );
   `);
   insert=conn.prepare('INSERT OR IGNORE INTO actual(sensor,time,f,point) VALUES(?,?,?,?)');
   latest=conn.prepare('SELECT time FROM actual WHERE sensor=? ORDER BY time DESC LIMIT 1');
   previous=conn.prepare('SELECT * FROM forecasts WHERE point=? AND kind=? ORDER BY captured DESC LIMIT 1');
   save=conn.prepare('INSERT INTO forecasts(point,kind,captured,lastSeen,issued,generated,grid,periods) VALUES(?,?,?,?,?,?,?,?)');
   seen=conn.prepare('UPDATE forecasts SET lastSeen=? WHERE point=? AND kind=? AND captured=?');
   db=conn;
  }catch(e){conn.close();throw e}
 }
 function write(key,operation){
  try{
   open();
   operation();
   errors.delete(key);
  }catch(e){
   if(!errors.has(key))console.warn('Temperature archive write failed',key,e.code);
   errors.add(key);
  }
 }
 const cursors=new Map();
 function readings(id,rows,point){
  if(!rows.length||rows.at(-1)[0]<=cursors.get(id))return;
  write(id,()=>{
   const last=cursors.get(id)??latest.get(id)?.time??0;
   if(rows.at(-1)[0]<=last)return;
   let start=rows.length-1;
   while(start>0&&rows[start-1][0]>last)start--;
   db.exec('BEGIN');
   try{
    for(let i=start;i<rows.length;i++){
     const [time,f]=rows[i];
     if(Number.isFinite(f))insert.run(id,time,f,point);
    }
    db.exec('COMMIT');
    cursors.set(id,rows.at(-1)[0]);
   }catch(e){db.exec('ROLLBACK');throw e}
  });
 }
 function forecast(point,kind,grid,captured,properties,periods){
  write(kind,()=>{
   const issued=Date.parse(properties.updateTime)||null;
   const generated=Date.parse(properties.generatedAt)||null;
   // Generated time alone may change on every request. Preserve the first
   // capture of each distinct issuance/content, even if a later revision reverts.
   const payload=deflateRawSync(JSON.stringify(periods));
   const prior=previous.get(point,kind);
   if(prior&&prior.grid===grid&&prior.issued===issued&&payload.equals(prior.periods)){
    seen.run(captured,point,kind,prior.captured);
   }else save.run(point,kind,captured,captured,issued,generated,grid,payload);
  });
 }
 function prune(now){
  const today=Math.floor(now/day);
  if(pruned===today)return;
  write('retention',()=>{
   const cutoff=now-retentionDays*day;
   db.prepare('DELETE FROM actual WHERE time<?').run(cutoff);
   db.prepare('DELETE FROM forecasts WHERE lastSeen<?').run(cutoff);
   pruned=today;
  });
 }
 function status(point){
  const result={retentionDays,storageOK:!!db&&!errors.size,errors:[...errors]};
  if(!db)return result;
  try{
   result.sensors=db.prepare('SELECT sensor,count(*) AS samples,min(time) AS first,max(time) AS last FROM actual GROUP BY sensor').all();
   result.forecasts=point?db.prepare('SELECT kind,count(*) AS snapshots,min(captured) AS first,max(lastSeen) AS last FROM forecasts WHERE point=? GROUP BY kind').all(point):[];
  }catch{result.storageOK=false}
  return result;
 }

 // Compare completed periods by end time, so adjacent pages never split a night.
 function accuracy(point,kind,hours,lead,offset,now=Date.now()){
  const hour=3600000,end=Math.floor(now/hour)*hour-offset*hour,start=end-hours*hour;
  const result={start,end,rows:[],configured:!!point};
  if(!point)return result;
  open();
  const first=db.prepare('SELECT min(captured) AS t FROM forecasts WHERE point=? AND kind=?').get(point,kind).t;
  result.first=first;
  if(!first||first>=end)return result;
  // A snapshot applies until the next capture, even when the feed repeats.
  // Include the predecessor at the left edge to handle long gaps in updates.
  const since=start-(lead+24)*hour;
  const prior=db.prepare('SELECT max(captured) AS t FROM forecasts WHERE point=? AND kind=? AND captured<?').get(point,kind,since).t;
  const snapshots=db.prepare('SELECT captured FROM forecasts WHERE point=? AND kind=? AND captured>=? AND captured<? ORDER BY captured').all(point,kind,prior??since,end);
  const read=db.prepare('SELECT periods FROM forecasts WHERE point=? AND kind=? AND captured=?');
  const targets=new Map();
  for(const {captured} of snapshots){
   const periods=JSON.parse(inflateRawSync(read.get(point,kind,captured).periods));
   for(const p of periods){
    const from=Date.parse(p.startTime),to=Date.parse(p.endTime);
    if(to<=start||to>end||from<captured||to-from>day)continue;
    if(kind==='daily'&&typeof p.isDaytime!=='boolean')continue;
    const type=kind==='hourly'?'hour':p.isDaytime?'high':'low';
    // Use the last version available at the cutoff. Never substitute a
    // revision captured after it, even if the NWS issue time was earlier.
    const key=from+'-'+to+'-'+type;
    if(!targets.has(key))targets.set(key,{from,to,type,forecast:null,actual:null});
    if(captured<=from-lead*hour)Object.assign(targets.get(key),{forecast:p.temperature,captured});
   }
  }
  const samples=db.prepare("SELECT time,f FROM actual WHERE sensor='outdoor' AND time>=? AND time<? AND point=? ORDER BY time");
  result.rows=[...targets.values()].sort((a,b)=>a.from-b.from);
  for(const row of result.rows){
   const {from,to,type}=row;
   let n=0,sum=0,high=-Infinity,low=Infinity,last=from,gap=0;
   for(const {time,f} of samples.iterate(from,to,point)){
    n++;sum+=f;high=Math.max(high,f);low=Math.min(low,f);
    gap=Math.max(gap,time-last);last=time;
   }
   row.samples=n;
   if(n>=.8*(to-from)/60000&&Math.max(gap,to-last)<=15*60000)
    row.actual=type==='hour'?sum/n:type==='high'?high:low;
  }
  return result;
 }
 function latestDaily(point,now){
  try{
   open();
   const row=previous.get(point,'daily');
   if(!row||row.lastSeen>now||now-row.lastSeen>6*3600000)return null;
   return {fetched:row.lastSeen,updated:row.issued||row.generated||row.captured,
    periods:JSON.parse(inflateRawSync(row.periods))};
  }catch{return null}
 }
 return {readings,forecast,latestDaily,prune,status,accuracy,close:()=>db?.close()};
}
