import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

test('shared device settings and independent history survive a restart',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'weather-devices-'));
 const file=name=>join(dir,name);
 let worker,url;
 async function stop(){
  if(worker?.exitCode===null&&worker.signalCode===null){
   const done=once(worker,'exit');
   worker.kill();
   await done;
  }
 }
 t.after(async()=>{await stop();rmSync(dir,{recursive:true,force:true})});
 async function start(){
  worker=spawn(process.execPath,['--input-type=module','-e',`
   globalThis.fetch=async url=>{
    if(!url.endsWith('/readings'))throw Error('Offline');
    const f=Number(new URL(url).hostname.split('.').pop());
    return Response.json({f,rh:55,hpa:800,...(f===7?{freeze:1,longest:2}:{})});
   };
   await import('./server.mjs');
  `],{cwd:new URL('.',import.meta.url),stdio:['ignore','pipe','inherit'],env:{
   ...process.env,STATION_HOST:'127.0.0.1',STATION_BIND:'127.0.0.1',STATION_PORT:'0',
   INDOOR_HOST:'10.0.0.12',OUTDOOR_HOST:'10.0.0.7',INDOOR_FILE:file('in.jsonl'),OUTDOOR_FILE:file('out.jsonl')
  }});
  const [line]=await Promise.race([once(worker.stdout,'data'),once(worker,'exit')]);
  url=String(line).trim().split(' ').at(-1);
 }
 const get=async path=>(await fetch(url+path)).json();
 const save=(version,devices,headers={'X-Station-Settings':'1'},location,temperatureUnit)=>fetch(url+'/api/devices',{
  method:'POST',headers,body:JSON.stringify({version,devices,location,temperatureUnit})
 });
 await start();
 const {settings}=await get('/api/weather');
 assert.equal(settings.temperatureUnit,'F');
 const before=readFileSync(file('out.jsonl'),'utf8');
 const primary=settings.devices;
 primary[0].name='Porch';
 primary[1].name='Indoors';
 const devices=[...primary,{name:'Greenhouse',address:'10.0.0.33'}];
 assert.equal((await save(0,devices,{})).status,403);
 for(const address of ['127.0.0.1','10.0.0.7','10.0.0.33:80','10.0.1.33','example.com']){
  assert.equal((await save(0,[...primary,{name:'In the Sun',address}])).status,400);
 }
 for(const name of [' porch ','   ','x'.repeat(21)]){
  assert.equal((await save(0,[...primary,{name,address:'10.0.0.33'}])).status,400);
 }
 const location={name:'Test town',latitude:40,longitude:-105};
 assert.equal((await save(0,devices,undefined,{...location,latitude:91})).status,400);
 assert.equal((await save(0,devices,undefined,location,'K')).status,400);
 const saved=await (await save(0,devices,undefined,location,'C')).json();
 assert.equal(saved.temperatureUnit,'C');
 const third=saved.devices[2];
 assert.equal((await save(0,primary)).status,409);
 const path='/api/history/'+third.id+'/temperature';
 const {points}=await get(path);
 assert.equal(points[0][1],33);
 third.name='In the Sun';
 assert.equal((await save(1,saved.devices)).status,200);
 await stop();
 await start();
 const current=(await get('/api/weather')).settings;
 assert.deepEqual(current.location,location);
 assert.equal(current.temperatureUnit,'C');
 assert.deepEqual(current.devices.map(d=>d.name),['Porch','Indoors','In the Sun']);
 assert.deepEqual((await get(path)).points,points);
 assert.equal(readFileSync(file('out.jsonl'),'utf8'),before);
 assert.equal((await save(2,primary,undefined,null,'F')).status,200);
 assert.equal((await get('/api/weather')).settings.temperatureUnit,'F');
 assert.equal((await get('/api/weather')).settings.location,null);
 assert.equal((await fetch(url+path)).status,404);
 assert.equal(JSON.parse(readFileSync(file(third.id+'-history.jsonl'),'utf8'))[1],33);
});
