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
