import {DatabaseSync} from 'node:sqlite';
import {deflateRawSync} from 'node:zlib';
import {readFileSync,writeFileSync,appendFileSync,renameSync} from 'node:fs';

export const day=86400000;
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

  async function poll(){
    try{
      const response=await fetch('http://'+host+'/readings',{signal:AbortSignal.timeout(4000),redirect:'error'});
      if(!response.ok)throw Error('Sensor unavailable');
      const {f,rh,hpa,freeze,longest}=await response.json();
      if(!valid(f,rh,hpa)||outdoor&&(!minutes(freeze)||!(longest===null||minutes(longest)))||
         role==='indoor'&&freeze!==undefined)throw Error('Unexpected sensor');
      if(stopped)return;
      const time=Date.now();
      live=outdoor?{time,f,rh,hpa,freeze,longest}:{time,f,rh,hpa};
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
    }catch{live=null}
  }
  function points(index,since){
    return rows.filter(r=>r[0]>=since&&Number.isFinite(r[index])).map(r=>[r[0],r[index]]);
  }
  return {poll,points,stop(){stopped=true},get rows(){return rows},get storageOK(){return storageOK},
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
 return {readings,forecast,prune,status,close:()=>db?.close()};
}
