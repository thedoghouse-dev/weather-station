import test from 'node:test';
import {freezeEvents} from './freeze.mjs';
import {temperatureArchive,day,dewPoint,station} from './station.mjs';
import {DatabaseSync} from 'node:sqlite';
import {inflateRawSync} from 'node:zlib';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

test('dew point uses paired samples, including below freezing, without changing the log',t=>{
 assert.equal(dewPoint(11,100),11);
 assert.ok(Math.abs(dewPoint(68,50)-48.66)<.05);
 assert.ok(Math.abs(dewPoint(20,80)-14.8)<.2);
 for(const rh of [0,-1,101,null,NaN])assert.equal(dewPoint(70,rh),null);
 assert.equal(dewPoint(null,80),null);
 const dir=mkdtempSync(join(tmpdir(),'weather-dew-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const file=join(dir,'out.jsonl'),now=Date.now();
 const rows=[[now-3000,12,100],[now-2000,null,50],[now-1000,36,null],[now,68,50]];
 const log=rows.map(row=>JSON.stringify([...row,800,0,0])).join('\n');
 writeFileSync(file,log);
 const sensor=station('unused',file,'outdoor');
 assert.deepEqual(sensor.points('dewpoint',now-2500),[[now,dewPoint(68,50)]]);
 assert.equal(readFileSync(file,'utf8'),log);
});

test('indoor retry recovers a fresh sample and never records cached values',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'weather-poll-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const file=join(dir,'indoor.jsonl');
 let now=Date.now();
 t.mock.method(Date,'now',()=>now);
 const waits=[];
 t.mock.method(AbortSignal,'timeout',ms=>{waits.push(ms);return new AbortController().signal});
 const timeout=()=>{throw new DOMException('Timed out','TimeoutError')};
 const drop=()=>{throw new TypeError('Connection reset')};
 const good=()=>Response.json({f:67,rh:52,hpa:810});
 const replies=[timeout,good,drop,timeout,drop,drop,good,()=>new Response('',{status:503}),
  good,()=>Response.json({f:null,rh:50,hpa:800}),good,()=>Response.json(null)];
 t.mock.method(globalThis,'fetch',async()=>replies.shift()());
 const sensor=station('unused',file);
 await sensor.poll();
 assert.deepEqual(waits,[4000,8000]);
 assert.equal(sensor.link.recovered,1);
 const first=sensor.live.time;
 const original=readFileSync(file,'utf8');
 now+=15000;
 await sensor.poll();
 assert.equal(sensor.live.time,first);
 assert.equal(sensor.link.lastError,'timeout');
 now+=15000;
 await sensor.poll();
 assert.equal(sensor.link.lastError,'network');
 assert.equal(sensor.link.failedPolls,2);
 now=first+44999;
 assert.equal(sensor.live.time,first);
 now++;
 assert.equal(sensor.live,null);
 assert.equal(readFileSync(file,'utf8'),original);
 now=first+60000;
 await sensor.poll();
 assert.equal(sensor.rows.length,2);
 assert.equal(sensor.live.time,now);
 for(const reason of ['HTTP 503','invalid reading','invalid reading']){
  if(!sensor.live)await sensor.poll();
  assert.ok(sensor.live);
  await sensor.poll();
  assert.equal(sensor.live,null);
  assert.equal(sensor.link.lastError,reason);
 }
 assert.equal(sensor.link.retries,3);
 assert.equal(sensor.rows.length,2);
 assert.equal(replies.length,0);
});

function freezes(rows,connected=true){
 return freezeEvents(rows.map(([m,f])=>[m*60000,f]),rows.map(([m,,n])=>[m*60000,n]),
   rows.at(-1)[0]*60000,connected);
}

test('a cold outdoor timer reset preserves the overnight duration and low',()=>{
 const rows=[[858,0.5,858],[860,0.2,0],[861,0.6,1],[862,0.8,2]];
 const [active,...older]=freezes(rows);
 assert.equal(older.length,0);
 assert.equal(active.reason,'active');
 assert.equal(active.start,0);
 assert.equal(active.minutes,862);
 assert.equal(active.low,0.2);
 assert.equal(freezes(rows,false)[0].reason,'gap');
 const [next,ended]=freezes([...rows,[863,32,0],[864,29,0]]);
 assert.equal(ended.reason,'ended');
 assert.equal(ended.minutes,863);
 assert.equal(next.minutes,0);
});

test('ambiguous resets near freezing or after missing data stay separate',()=>{
 for(const pair of [[[10,31.9,10],[11,29,0]],[[10,29,10],[11,31.9,0]],[[10,1,10],[14,1,0]]]){
  const [active,prior]=freezes(pair);
  assert.equal(active.minutes,0);
  assert.equal(prior.reason,'gap');
 }
 assert.equal(freezes([[10,1,10],[14,1,14]])[0].minutes,14);
});

async function testHub(t,env={}){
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
   INDOOR_HOST:'10.0.0.12',OUTDOOR_HOST:'10.0.0.7',INDOOR_FILE:file('in.jsonl'),OUTDOOR_FILE:file('out.jsonl'),
   BACKUP_STATUS_FILE:file('backup.json'),...env
  }});
  const [line]=await Promise.race([once(worker.stdout,'data'),once(worker,'exit')]);
  url=String(line).trim().split(' ').at(-1);
 }
 const get=async path=>(await fetch(url+path)).json();
 await start();
 return {get,url:()=>url,file,restart:async()=>{await stop();await start()}};
}

test('Special system controls need explicit local installation and retain calendar CSP',async t=>{
 const {get,url,file,restart}=await testHub(t,{STATION_EDITION:'special'});
 assert.equal((await get('/api/weather')).specialControls,false);
 writeFileSync(file('.special-controls'),'');
 writeFileSync(file('paired-hosts.json'),JSON.stringify({indoor:'10.0.0.23',outdoor:'10.0.0.7',checked:Date.now()}));
 await restart();
 assert.equal((await get('/api/weather')).specialControls,true);
 assert.equal((await get('/api/indoor')).f,23);
 assert.equal((await get('/api/weather')).values.temperature.value,7);
 const policy=(await fetch(url())).headers.get('content-security-policy');
 for(const port of ['8733','8734'])assert.ok(policy.includes('http://127.0.0.1:'+port));
 assert.equal((await fetch(url()+'/reset/confirm',{method:'POST'})).status,403);
});

test('Standard keeps USB and weather settings but excludes network backup, agenda and releases',async t=>{
 const {get,url,file,restart}=await testHub(t,{STATION_EDITION:'standard'});
 writeFileSync(file('backup.json'),JSON.stringify({mode:'disabled',networkConfigured:true,checked:Date.now(),queued:0,delivered:null,snapshotFailed:false}));
 const w=await get('/api/weather');
 assert.equal(w.edition,'standard');
 assert.deepEqual(w.features,{agenda:false,networkBackup:false,releaseChecks:false});
 assert.equal(w.canInstall,false);
 assert.equal(w.settings.networkConfigured,false);
 assert.equal(w.settings.backupMode,'disabled');
 assert.equal((await get('/api/updates/check')).updateInfo.status,'manual');
 assert.doesNotMatch((await fetch(url())).headers.get('content-security-policy'),/8733/);
 const save=backupMode=>fetch(url()+'/api/devices',{method:'POST',headers:{'X-Station-Settings':'1'},
  body:JSON.stringify({...w.settings,temperatureUnit:'C',edition:'special',backupMode})});
 assert.equal((await save('network')).status,400);
 assert.equal((await save('usb')).status,200);
 await restart();
 const next=await get('/api/weather');
 assert.equal(next.edition,'standard');
 assert.equal(next.settings.temperatureUnit,'C');
 assert.equal(next.settings.backupMode,'usb');
 assert.equal((await fetch(url()+'/api/install',{method:'POST'})).status,403);
});

test('Special and legacy profiles retain agenda, network and update support',async t=>{
 for(const env of [{},{STATION_EDITION:'special'}]){
  const {get,url}=await testHub(t,env);
  const w=await get('/api/weather');
  assert.equal(w.edition,'special');
  assert.deepEqual(w.features,{agenda:true,networkBackup:true,releaseChecks:true});
  assert.match((await fetch(url())).headers.get('content-security-policy'),/8733/);
 }
});

test('display assignments survive old clients, moves and restarts without replacing feeds',async t=>{
 const {get,url,restart}=await testHub(t);
 const settings=async()=>(await get('/api/weather')).settings;
 const save=({version,devices})=>fetch(url()+'/api/devices',{
  method:'POST',headers:{'X-Station-Settings':'1'},body:JSON.stringify({version,devices})
 });
 const initial=await settings();
 initial.devices[0].room='Front Porch';
 initial.devices[1].room='Bedroom';
 initial.devices.push({name:'Study',address:'10.0.0.33',displayGroup:'inside'},
  {name:'Greenhouse',address:'10.0.0.34',displayGroup:'outside'},
  {name:'Bench',address:'10.0.0.35'});
 assert.equal((await save(initial)).status,200);
 const first=await settings(),ids=first.devices.map(d=>d.id);
 const groups=s=>s.devices.map(d=>d.displayGroup);
 assert.deepEqual(groups(first),['outside','inside','inside','outside','inside']);
 assert.deepEqual(first.devices.map(d=>d.room),['Front Porch','Bedroom','','','']);
 for(const d of first.devices){delete d.displayGroup;delete d.room}
 assert.equal((await save(first)).status,200);
 const current=await settings();
 assert.deepEqual(groups(current),['outside','inside','inside','outside','inside']);
 current.devices[0].displayGroup='bad';
 assert.equal((await save(current)).status,400);
 current.devices[0].displayGroup='inside';
 current.devices[1].displayGroup='outside';
 for(const invalid of ['garage',null,{},false]){
  current.devices[2].displayGroup=invalid;
  assert.equal((await save(current)).status,400);
 }
 current.devices[2].displayGroup='none';
 for(const invalid of ['x'.repeat(21),'x\ny',null,{}]){
  current.devices[2].room=invalid;
  assert.equal((await save(current)).status,400);
 }
 current.devices[2].room=' Office ';
 current.devices[1].room='';
 current.devices[3].displayGroup='inside';
 current.devices[4].displayGroup='inside';
 assert.equal((await save(current)).status,200);
 await restart();
 const saved=await settings();
 assert.deepEqual(groups(saved),['inside','outside','inside','inside','inside']);
 assert.deepEqual(saved.devices.map(d=>d.room),['Front Porch','','Office','','']);
 assert.deepEqual(saved.devices.map(d=>d.id),ids);
 assert.equal((await get('/api/history/'+ids[2]+'/temperature')).points[0][1],33);
});

test('optional backup reports expose only verified fields and flag stale or invalid results',async t=>{
 const {get,file}=await testHub(t);
 const status=async()=>(await get('/api/weather')).backup;
 assert.equal(await status(),undefined);
 const report=(values)=>writeFileSync(file('backup.json'),JSON.stringify({...values,privateError:'hidden'}));
 const fresh={checked:Date.now(),queued:2,delivered:null,snapshotFailed:false};
 report(fresh);
 assert.deepEqual(await status(),{...fresh,stale:false});
 const old={...fresh,checked:Date.now()-3600000,delivered:Date.now()-7200000,queued:0,snapshotFailed:true};
 report(old);
 assert.deepEqual(await status(),{...old,stale:true});
 report({...fresh,queued:-1});
 assert.deepEqual(await status(),{unavailable:true});
 writeFileSync(file('backup.json'),'{');
 assert.deepEqual(await status(),{unavailable:true});
});

test('hub photos persist independently, reject invalid writes and support removal',async t=>{
 const {url,get,restart}=await testHub(t);
 const path='/api/photos';
 const headers={'X-Station-Photo':'1','Content-Type':'image/jpeg'};
 // One black pixel encoded by a browser canvas.
 const jpeg=Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/2wBDAQMDAwQDBAgEBAgQCwkLEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBD/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAn/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AJVAA//Z','base64');
 const post=(body,h=headers)=>fetch(url()+path,{method:'POST',headers:h,body});
 assert.deepEqual(await get(path),[]);
 assert.equal((await post(jpeg,{})).status,403);
 assert.equal((await post(jpeg,{...headers,'Sec-Fetch-Site':'cross-site'})).status,403);
 assert.equal((await post(jpeg,{...headers,'Content-Type':'text/html'})).status,415);
 assert.equal((await post('invalid')).status,400);
 assert.equal((await post(jpeg.subarray(0,-2))).status,400);
 const result=await post(jpeg);
 assert.equal(result.status,201);
 const {id}=await result.json();
 await restart();
 assert.deepEqual(await get(path),[{id,number:1}]);
 const photo=url()+path+'/'+id;
 const response=await fetch(photo);
 assert.equal(response.headers.get('content-type'),'image/jpeg');
 assert.deepEqual(Buffer.from(await response.arrayBuffer()),jpeg);
 assert.equal((await fetch(photo,{method:'DELETE'})).status,403);
 assert.equal((await fetch(photo,{method:'DELETE',headers})).status,204);
 assert.equal((await fetch(photo)).status,404);
 assert.deepEqual(await get(path),[]);
});

test('backup modes preserve legacy network defaults, reject missing services and survive older clients',async t=>{
 const {get,file,url,restart}=await testHub(t);
 const settings=async()=>(await get('/api/weather')).settings;
 const {devices,backupMode,backupManaged}=await settings();
 assert.equal(backupMode,'disabled');
 assert.equal(backupManaged,false);
 const save=(version,backupMode)=>fetch(url()+'/api/devices',{
  method:'POST',headers:{'X-Station-Settings':'1','Content-Type':'application/json'},
  body:JSON.stringify({version,devices,backupMode})
 });
 const report=(networkConfigured,checked=Date.now())=>writeFileSync(file('backup.json'),JSON.stringify({
  mode:networkConfigured?'network':'disabled',networkConfigured,checked,delivered:null,queued:0,snapshotFailed:false
 }));
 assert.equal((await save(0,'usb')).status,400);
 report(false);
 assert.equal((await save(0,'network')).status,400);
 report(true,Date.now()-3600000);
 assert.equal((await save(0,'usb')).status,400);
 report(true);
 assert.equal((await settings()).backupMode,'network');
 for(const invalid of [null,{},'other',false])assert.equal((await save(0,invalid)).status,400);
 assert.equal((await save(0,'usb')).status,200);
 assert.equal((await save(0,'disabled')).status,409);
 assert.equal((await save(1)).status,200);
 await restart();
 assert.equal((await settings()).backupMode,'usb');
 assert.equal((await save(2,'disabled')).status,200);
 await restart();
 assert.equal((await settings()).backupMode,'disabled');
 assert.equal((await save(3,'network')).status,200);
 assert.equal((await settings()).backupMode,'network');
});

test('indoor warning defaults off, validates, survives older clients and restarts, and disables',async t=>{
 const {get,url,restart}=await testHub(t);
 const current=async()=>(await get('/api/weather')).settings;
 const {devices,indoorLowF}=await current();
 assert.equal(indoorLowF,null);
 const save=(version,threshold)=>fetch(url()+'/api/devices',{
  method:'POST',headers:{'X-Station-Settings':'1','Content-Type':'application/json'},
  body:JSON.stringify({version,devices,indoorLowF:threshold})
 });
 for(const value of ['45',false,-41,123])assert.equal((await save(0,value)).status,400);
 assert.equal((await save(0,45.5)).status,200);
 assert.equal((await save(1)).status,200);
 await restart();
 assert.equal((await current()).indoorLowF,45.5);
 assert.equal((await save(2,0)).status,200);
 assert.equal((await current()).indoorLowF,0);
 assert.equal((await save(3,null)).status,200);
 await restart();
 assert.equal((await current()).indoorLowF,null);
});

test('shared device settings and independent history survive a restart',async t=>{
 const {file,get,url,restart}=await testHub(t);
 const save=(version,devices,headers={'X-Station-Settings':'1'},location,temperatureUnit)=>fetch(url()+'/api/devices',{
  method:'POST',headers,body:JSON.stringify({version,devices,location,temperatureUnit})
 });
 // All non-sensor requests from the worker are blocked above.
 const search=query=>get('/api/locations?q='+encodeURIComponent(query));
 const [zip]=await search('10001');
 assert.equal(zip.name,'New York, New York');
 assert.equal((await search('02108'))[0].zip,'02108');
 const options=await get('/api/locations?choices=1&q=10001');
 assert.deepEqual(options[0],zip);
 assert.ok(options.length>1);
 assert.ok(options.slice(1).every(p=>p.name===zip.name&&p.zip!==zip.zip&&p.miles>=0));
 const town=await get('/api/locations?choices=1&q=Denver%2C%20CO');
 assert.deepEqual(town[0],(await search('Denver, CO'))[0]);
 assert.ok(town.slice(1).some(p=>p.zip));
 assert.ok(zip.latitude>40&&zip.latitude<41&&zip.longitude<-73&&zip.longitude>-75);
 assert.equal((await search('02108'))[0].name,'Boston, Massachusetts');
 assert.deepEqual(await search('denver, co'),await search('Denver, Colorado'));
 assert.equal((await search('Denver, CO')).length,1);
 assert.deepEqual(await search('00000'),[]);
 assert.deepEqual(await search('Denver, ZZ'),[]);
 assert.deepEqual(await search('123 Main St'),[]);
 assert.deepEqual(await get('/api/alerts'),{alerts:[],checked:null});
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
 const outdoor=await get('/api/weather'),room=await get('/api/indoor');
 assert.equal(outdoor.values.dewpoint.value,dewPoint(7,55));
 assert.equal(room.dewpoint,dewPoint(12,55));
 assert.equal(outdoor.settings.devices[2].live.dewpoint,dewPoint(33,55));
 for(const [prefix,f,recent] of [['',7,outdoor.dewpointHistory],['indoor-',12,room.dewpointHistory],[third.id+'/',33]]){
  const archive=await get('/api/history/'+prefix+'dewpoint');
  assert.equal(archive.points[0][1],dewPoint(f,55));
  if(recent)assert.deepEqual(recent,archive.points);
 }
 assert.equal((await save(0,primary)).status,409);
 const path='/api/history/'+third.id+'/temperature';
 const {points}=await get(path);
 assert.equal(points[0][1],33);
 third.name='In the Sun';
 assert.equal((await save(1,saved.devices)).status,200);
 await restart();
 const current=(await get('/api/weather')).settings;
 assert.deepEqual(current.location,location);
 assert.equal(current.temperatureUnit,'C');
 assert.deepEqual(current.devices.map(d=>d.name),['Porch','Indoors','In the Sun']);
 assert.deepEqual((await get(path)).points,points);
 assert.equal(readFileSync(file('out.jsonl'),'utf8'),before);
 assert.equal((await save(2,primary,undefined,null,'F')).status,200);
 assert.equal((await get('/api/weather')).settings.temperatureUnit,'F');
 assert.equal((await get('/api/weather')).settings.location,null);
 assert.equal((await fetch(url()+path)).status,404);
 assert.equal(JSON.parse(readFileSync(file(third.id+'-history.jsonl'),'utf8'))[1],33);
});

test('NWS forecast and alerts share requests, filter expired messages and handle outages and location changes',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'weather-forecast-'));
 const location={latitude:39.741,longitude:-104.991};
 const devices=[{id:'outdoor',name:'Outside'},{id:'indoor',name:'Inside'}];
 writeFileSync(join(dir,'devices.json'),JSON.stringify({version:1,location,devices}));
 const worker=spawn(process.execPath,['--input-type=module','-e',`
  let now=Date.parse('2026-01-01T03:10:00-07:00'),count=0;
  Date.now=()=>now;
  const interval=globalThis.setInterval;
  let tick;
  globalThis.setInterval=(fn,ms,...args)=>{
   if(ms===60000)tick=fn;
   return interval(fn,ms,...args);
  };
  process.on('message',minutes=>{
   now+=minutes*60000;
   process.send(count);
   tick();
  });
  let requests=0;
  const alerts='https://api.weather.gov/alerts/active?point=39.74,-104.99';
  const start=now;
  const stamp=ms=>new Date(start+ms).toISOString();
  const sample={event:'Wind Advisory',status:'Actual',messageType:'Alert',severity:'Moderate',
   effective:stamp(-10000),expires:stamp(600000),instruction:'Example instructions'};
  function feature(id,overrides={}){
   return {properties:{...sample,id,...overrides}};
  }
  function bulletin(){
   requests++;
   if(requests===1)return Response.json({features:[
    feature('a'),feature('a'),feature('test',{status:'Test'}),feature('old',{expires:stamp(-1000)}),
    feature('ended',{ends:stamp(-1000)}),feature('future',{effective:stamp(5000)}),
    feature('cancel',{messageType:'Cancel'}),
    feature('b',{event:'Storm Warning',messageType:'Update',severity:'Severe',ends:stamp(2000),onset:stamp(1000)})
   ]});
   if(requests===2)return Response.json({features:[]});
   throw Error('Offline');
  }
  const forecast='https://api.weather.gov/gridpoints/BOU/63,62/forecast';
  globalThis.fetch=async url=>{
   if(url===alerts)return bulletin();
   if(url==='https://api.weather.gov/points/39.74,-104.99')
    return Response.json({properties:{forecast,observationStations:forecast.replace('forecast','stations'),timeZone:'America/Denver'}});
   if(url===forecast.replace('forecast','stations'))return Response.json({features:['OLD','NEW'].map(stationIdentifier=>({properties:{stationIdentifier}}))});
   if(url.endsWith('/observations/latest'))return Response.json({properties:{
    timestamp:stamp(url.includes('/OLD/')?-7200000:0),textDescription:'Light Snow'
   }});
   if(url===forecast+'/hourly')return Response.json({properties:{periods:[
    {startTime:stamp(0),endTime:stamp(3600000),temperature:now===start?29:28,temperatureUnit:'F',shortForecast:'Overcast'}
   ]}});
   if(url===forecast&&++count===1){
    const start=Date.parse('2025-12-31T18:00:00-07:00');
    const iso=i=>new Date(start+i*43200000-7*3600000).toISOString().slice(0,19)+'-07:00';
    const periods=Array.from({length:13},(_,i)=>({startTime:iso(i),endTime:iso(i+1),isDaytime:i%2===1,
     temperature:20+i,temperatureUnit:'F',shortForecast:'Snow',probabilityOfPrecipitation:{value:i}}));
    return Response.json({properties:{periods}});
   }
   throw Error('Offline');
  };
  await import('./server.mjs');
 `],{cwd:new URL('.',import.meta.url),stdio:['ignore','pipe','inherit','ipc'],env:{
  ...process.env,STATION_HOST:'127.0.0.1',STATION_BIND:'127.0.0.1',STATION_PORT:'0',
  INDOOR_FILE:join(dir,'in.jsonl'),OUTDOOR_FILE:join(dir,'out.jsonl')
 }});
 t.after(async()=>{
  if(worker.exitCode===null){const exit=once(worker,'exit');worker.kill();await exit}
  rmSync(dir,{recursive:true,force:true});
 });
 const [line]=await Promise.race([once(worker.stdout,'data'),once(worker,'exit')]);
 const base=String(line).trim().split(' ').at(-1);
 const get=async()=> (await fetch(base+'/api/forecast')).json();
 const advance=async minutes=>{
  const message=once(worker,'message');
  worker.send(minutes);
  return (await message)[0];
 };
 // No browser forecast request yet. Both feeds must already be on disk.
 const archiveStatus=async()=> (await fetch(base+'/api/history/status')).json();
 const comparison=base+'/api/history/accuracy?kind=hourly&hours=24&lead=0&offset=0';
 assert.equal((await (await fetch(comparison)).json()).configured,true);
 assert.equal((await fetch(comparison.replace('hours=24','hours=99999'))).status,400);
 const initialStatus=await archiveStatus();
 assert.ok(initialStatus.storageOK);
 assert.deepEqual(initialStatus.forecasts.map(f=>f.kind).sort(),['daily','hourly']);
 const alerts=async()=> (await fetch(base+'/api/alerts')).json();
 const alpine=async()=> (await fetch(base+'/api/alpine')).json();
 const observed=await alpine();
 assert.equal(observed.report.id,'NEW');
 assert.equal(observed.report.text,'Light Snow');
 assert.equal((await get()).hourly.text,'Overcast');
 const [initial,shared]=await Promise.all([alerts(),alerts()]);
 assert.deepEqual(initial,shared);
 assert.deepEqual(initial.alerts.map(a=>a.id),['b','a']);
 assert.equal(initial.alerts[0].instruction,'Example instructions');
 await advance(0.05);
 assert.deepEqual((await alerts()).alerts.map(a=>a.id),['a']);
 await advance(1);
 const clear=await alerts();
 assert.ok(clear.checked);
 assert.deepEqual(clear.alerts,[]);
 await advance(1);
 assert.equal((await alerts()).checked,null);
 const [first,second]=await Promise.all([get(),get()]);
 assert.deepEqual(first,second);
 assert.equal(first.days.length,5);
 assert.equal(first.days[0].early.chance,0);
 assert.deepEqual(first.days[0].periods.map(p=>p.f),[21,22]);
 // Started at 03:10. No refresh until 03:30, even with a browser request.
 assert.equal(await advance(17),1);
 assert.equal((await get()).stale,false);
 assert.equal(await advance(1),1);
 const scheduled=await archiveStatus();
 assert.equal(scheduled.forecasts.find(f=>f.kind==='hourly').snapshots,2);
 const backup=await get();
 assert.equal(backup.stale,true);
 const afterFailure=await archiveStatus();
 assert.equal(afterFailure.daily,'retrying');
 assert.equal(afterFailure.forecasts.find(f=>f.kind==='daily').snapshots,1);
 assert.deepEqual(backup.days,first.days);
 assert.equal(await advance(360),2);
 assert.deepEqual((await get()).days,[]);
 const change=await fetch(base+'/api/devices',{method:'POST',headers:{'X-Station-Settings':'1'},
  body:JSON.stringify({version:1,devices,location:{latitude:40,longitude:-105}})});
 assert.equal(change.status,200);
 assert.deepEqual(await alerts(),{point:'40.00,-105.00',alerts:[],checked:null});
 assert.deepEqual(await get(),{point:'40.00,-105.00',days:[]});
});


test('offline restart restores only recent daily periods without recording a new capture',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'weather-restart-'));
 const now=Date.parse('2026-01-02T10:00:00-07:00'),hour=3600000;
 const devices=[{id:'outdoor',name:'Outside'},{id:'indoor',name:'Inside'}];
 writeFileSync(join(dir,'devices.json'),JSON.stringify({version:1,location:{latitude:39,longitude:-105},devices}));
 const store=temperatureArchive(join(dir,'temperature-history.sqlite'));
 const point='39.00,-105.00',stamp=h=>new Date(now+h*hour).toISOString();
 const periods=[-10,0,10].map((h,i)=>({startTime:stamp(h),endTime:stamp(h+10),temperature:40+i,
  temperatureUnit:'F',isDaytime:i===1,shortForecast:'Clear'}));
 for(const age of [9,5])store.forecast(point,'daily','grid',now-age*hour,{updateTime:stamp(-10)},periods);
 assert.equal(store.latestDaily('other',now),null);
 assert.equal(store.latestDaily(point,now-6*hour),null);
 assert.equal(store.latestDaily(point,now+hour).fetched,now-5*hour);
 assert.equal(store.latestDaily(point,now+hour+1),null);
 store.close();
 const worker=spawn(process.execPath,['--input-type=module','-e',`
  let now=${now},online=false;
  Date.now=()=>now;
  process.on('message',minutes=>{now+=minutes*60000;online=minutes===6;process.send('ok')});
  const forecast='https://api.weather.gov/gridpoints/BOU/63,62/forecast';
  globalThis.fetch=async url=>{
   if(online&&url.includes('/points/'))return Response.json({properties:{forecast,timeZone:'America/Denver'}});
   if(online&&url===forecast)return Response.json({properties:{periods:${JSON.stringify(periods)}.map(p=>({...p,temperature:66}))}});
   throw Error('Offline');
  };
  await import('./server.mjs');
 `],{cwd:new URL('.',import.meta.url),stdio:['ignore','pipe','inherit','ipc'],env:{
  ...process.env,STATION_HOST:'127.0.0.1',STATION_BIND:'127.0.0.1',STATION_PORT:'0',
  INDOOR_FILE:join(dir,'in.jsonl'),OUTDOOR_FILE:join(dir,'out.jsonl')
 }});
 t.after(async()=>{
  if(worker.exitCode===null){const exit=once(worker,'exit');worker.kill();await exit}
  rmSync(dir,{recursive:true,force:true});
 });
 const [line]=await once(worker.stdout,'data');
 const base=String(line).trim().split(' ').at(-1);
 const get=async path=>(await fetch(base+'/api/'+path)).json();
 const cached=await get('forecast');
 assert.equal(cached.stale,true);
 assert.equal(cached.updated,now-10*hour);
 assert.deepEqual(cached.days[0].periods.map(p=>p.f),[41,42]);
 const status=await get('history/status');
 assert.equal(status.daily,'retrying');
 assert.equal(status.dailyFailure,'invalid response');
 assert.equal(status.forecasts[0].last,now-5*hour);
 assert.equal(status.forecasts[0].snapshots,1);
 worker.send(61);await once(worker,'message');
 assert.deepEqual((await get('forecast')).days,[]);
 worker.send(6);await once(worker,'message');
 const fresh=await get('forecast');
 assert.equal(fresh.stale,false);
 assert.equal(fresh.days[0].periods[0].f,66);
});

test('archive imports once, keeps revised predictions, survives restart and retains a leap year',t=>{
 const dir=mkdtempSync(join(tmpdir(),'weather-archive-'));
 const path=join(dir,'temperature-history.sqlite');
 let store=temperatureArchive(path);
 t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true})});
 const now=Date.UTC(2026,11,18),then=now-366*day,expired=now-402*day;
 const point='39.74,-104.99',grid='sample';
 const rows=[[expired,1],[then,25],[then+60000,28]];
 store.readings('outdoor',rows,null);
 store.readings('indoor',rows,null);
 const issued={updateTime:new Date(then-60000).toISOString()};
 const record=(at,f,kind='hourly')=>store.forecast(point,kind,grid,at,issued,[{temperature:f,startTime:then+day}]);
 record(expired,12);
 record(then,34);
 store.close();
 store=temperatureArchive(path);
 store.readings('outdoor',[...rows,[now,33]],point);
 record(then+1000,34);
 record(then+2000,36);
 record(then+3000,34);
 record(then+4000,40,'daily');
 store.prune(now);
 const status=store.status(point);
 assert.ok(status.storageOK);
 assert.equal(status.retentionDays,400);
 assert.equal(status.sensors.find(s=>s.sensor==='outdoor').samples,3);
 assert.equal(status.sensors.find(s=>s.sensor==='indoor').samples,2);
 assert.equal(store.status('other').forecasts.length,0);
 const db=new DatabaseSync(path,{readOnly:true});
 try{
  const saved=db.prepare("SELECT * FROM forecasts WHERE kind='hourly' ORDER BY captured").all();
  assert.deepEqual(saved.map(r=>JSON.parse(inflateRawSync(r.periods))[0].temperature),[34,36,34]);
  assert.equal(saved[0].captured,then);
  assert.equal(saved[0].lastSeen,then+1000);
  assert.equal(saved[0].issued,then-60000);
  assert.equal(db.prepare('SELECT point FROM actual ORDER BY time DESC LIMIT 1').get().point,point);
  assert.equal(db.prepare('SELECT min(time) AS t FROM actual').get().t,then);
 }finally{db.close()}
});

test('accuracy respects capture cutoff, point, sensor, coverage and hour boundaries',t=>{
 const a=temperatureArchive(':memory:');
 t.after(()=>a.close());
 const h=3600000,start=Date.UTC(2026,10,1,7);
 const period=(i,temperature)=>({temperature,startTime:new Date(start+i*h).toISOString(),endTime:new Date(start+(i+1)*h).toISOString()});
 const save=(point,at,temp)=>a.forecast(point,'hourly','grid',start+at*h,{},[period(0,temp),period(1,60),period(2,70)]);
 save('A',-24,48);
 save('A',-1,52);
 save('B',-.5,90);
 save('A',.1,100);
 const rows=Array.from({length:120},(_,i)=>[start+i*60000,i<30?40:60]);
 a.readings('indoor',rows.map(([t])=>[t,90]),'A');
 a.readings('outdoor',rows.slice(0,100),'A');
 a.readings('outdoor',rows.slice(100),'B');
 const compare=(lead,offset=0)=>a.accuracy('A','hourly',24,lead,offset,start+2.5*h).rows;
 assert.deepEqual(compare(0).map(r=>[r.forecast,r.actual,r.samples]),[[52,50,60],[60,null,40]]);
 assert.equal(compare(24)[0].forecast,48);
 assert.equal(compare(72)[0].forecast,null);
 assert.deepEqual(compare(0,24),[]);
 assert.equal(a.accuracy(null,'hourly',24,0,0).configured,false);
});
test('daily extrema span midnight and DST and exclude long outages',t=>{
 const a=temperatureArchive(':memory:');
 t.after(()=>a.close());
 const start=Date.parse('2026-10-31T06:00:00-06:00');
 const periods=[
  {startTime:'2026-10-31T06:00:00-06:00',endTime:'2026-10-31T18:00:00-06:00',temperature:70,isDaytime:true},
  {startTime:'2026-10-31T18:00:00-06:00',endTime:'2026-11-01T06:00:00-07:00',temperature:35,isDaytime:false}
 ];
 const rows=Array.from({length:1500},(_,i)=>[start+i*60000,i===719?71:i===1499?31:50]);
 for(const point of ['A','B'])a.forecast(point,'daily','grid',start-day,{},periods);
 a.readings('outdoor',rows.slice(0,720),'A');
 a.readings('outdoor',rows.slice(720,740),'B');
 a.readings('outdoor',rows.slice(740),'A');
 const compare=()=>a.accuracy('A','daily',168,24,0,start+25*3600000).rows;
 assert.deepEqual(compare().map(r=>[r.type,r.actual]),[['high',71],['low',null]]);
 const b=temperatureArchive(':memory:');
 t.after(()=>b.close());
 b.forecast('A','daily','grid',start-day,{},periods);
 b.readings('outdoor',rows,'A');
 assert.equal(b.accuracy('A','daily',168,24,0,start+25*3600000).rows[1].actual,31);
});
