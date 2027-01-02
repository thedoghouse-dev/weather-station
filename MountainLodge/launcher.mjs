// Stable Docker entry point. Only promote a candidate after probing it on the live port.
import {fork} from 'node:child_process';
import {once} from 'node:events';
import {get} from 'node:http';
import {readFileSync,writeFileSync,renameSync,copyFileSync,existsSync} from 'node:fs';
import {join,basename} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {installedRevision} from './updates.mjs';

const port=Number(process.env.STATION_PORT??8732);
const root=process.env.STATION_RELEASES||'/releases',pointer=join(root,'active.json');
const standard=process.env.STATION_EDITION==='standard';
const original={dir:import.meta.dirname,version:standard?
  JSON.parse(readFileSync(join(import.meta.dirname,'build.json'),'utf8')).revision:installedRevision()};
let active=existsSync(pointer)?JSON.parse(readFileSync(pointer,'utf8')):original;
let child,changing=false;
function start(release,failed=''){
  const worker=fork(join(release.dir,'server.mjs'),[],{
    cwd:release.dir,env:{...process.env,STATION_REVISION:release.version,FAILED_UPDATE:failed}
  });
  worker.on('exit',()=>{if(!changing&&worker===child)process.exit(1)});
  worker.on('message',message=>{
    if(changing||worker!==child||!/^([a-f0-9]{40})-[a-zA-Z0-9]{6}$/.test(message?.name))return;
    void switchTo({dir:join(root,message.name),version:message.name.slice(0,40)});
  });
  return worker;
}
function probe(path){
  return new Promise(resolve=>{
    const req=get({host:'127.0.0.1',port,path,headers:{Host:process.env.STATION_HOST+':'+port}},res=>{
      let text='';
      res.on('data',chunk=>text+=chunk);
      res.on('end',()=>resolve(res.statusCode===200?text:''));
      res.on('error',()=>resolve(''));
    });
    req.setTimeout(6000,()=>req.destroy());
    req.on('error',()=>resolve(''));
  });
}
async function stop(){
  if(child.exitCode!==null||child.signalCode!==null)return;
  const done=once(child,'exit');
  child.kill();
  const timer=setTimeout(()=>child.kill('SIGKILL'),3000);
  await done;
  clearTimeout(timer);
}
async function switchTo(next){
  changing=true;
  try{
    await stop();
    for(const path of [process.env.INDOOR_FILE,process.env.OUTDOOR_FILE]){
      if(existsSync(path))copyFileSync(path,join(root,'backup-'+basename(path)));
    }
    child=start(next);
    for(let i=0;i<24;i++){
      await wait(250);
      if(child.exitCode!==null||child.signalCode!==null)break;
      const text=await probe('/api/weather');
      if(!text)continue;
      const weather=JSON.parse(text);
      const indoor=JSON.parse(await probe('/api/indoor'));
      if(standard&&(weather.edition!=='standard'||weather.updateInfo?.channel!=='stable'||!weather.canInstall))break;
      if(weather.revision!==next.version||!weather.storageOK||!indoor.storageOK||
         !(await probe('/')).includes('id="updateInfo"'))break;
      writeFileSync(pointer+'.tmp',JSON.stringify(next));
      renameSync(pointer+'.tmp',pointer);
      active=next;
      console.log('Installed',active.version);
      return;
    }
    throw Error('Dashboard startup check failed');
  }catch(error){
    console.error('Restoring previous dashboard',error.message);
    await stop();
    child=start(active,next.version);
  }finally{changing=false}
}
child=start(active);
function shutdown(){changing=true;stop().finally(()=>process.exit(0))}
process.on('SIGTERM',shutdown);
if(process.connected)process.on('disconnect',shutdown);
