// One-time conversion of the previous dashboard snapshot, preserving exact timestamps.
import {readFileSync,writeFileSync} from 'node:fs';
const [input,output]=process.argv.slice(2);
const {arc,weather}=JSON.parse(readFileSync(input,'utf8'));
if(weather.problem||weather.backfill!=='ready')throw Error('Incomplete dashboard snapshot');
const rows=new Map();
for(const [index,points] of [arc.temperature,arc.humidity,arc.pressure,weather.freezeHistory].entries()){
  if(!points.length)throw Error('Empty history');
  for(const [t,v] of points){
    if(!Number.isSafeInteger(t)||!Number.isFinite(v))throw Error('Invalid historical reading');
    const row=rows.get(t)??[t,null,null,null,null,null];
    row[index+1]=v;
    rows.set(t,row);
  }
}
const lines=[...rows.values()].sort((a,b)=>a[0]-b[0]).map(row=>JSON.stringify(row));
writeFileSync(output,lines.join('\n')+'\n',{flag:'wx'});
