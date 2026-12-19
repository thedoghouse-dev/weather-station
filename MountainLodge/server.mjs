import {createServer} from 'node:http';
import {readFileSync,writeFileSync,renameSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {isIPv4} from 'node:net';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {summarize} from './freeze.mjs';
import {updateChecker,installedRevision} from './updates.mjs';
import {basename,dirname,join} from 'node:path';
const revision=installedRevision(),updates=updateChecker(revision,fetch,process.send?'/data/dashboard-version.json':null);
const canInstall=!!process.send&&!!revision;
const file = name => fileURLToPath(new URL(name,import.meta.url));
const host=process.env.STATION_HOST||'127.0.0.1';
let port=Number(process.env.STATION_PORT??8732),home='http://'+host+':'+port;
const types={'/':'text/html; charset=utf-8','/style.css':'text/css','/app.js':'text/javascript','/range.png':'image/png'};
import {station,day} from './station.mjs';
const primary={outdoor:process.env.OUTDOOR_HOST||'10.0.0.7',indoor:process.env.INDOOR_HOST||'10.0.0.12'};
const indoor=station(primary.indoor,process.env.INDOOR_FILE||file('indoor-history.jsonl'));
const outdoor=station(primary.outdoor,process.env.OUTDOOR_FILE||file('outdoor-history.jsonl'),'outdoor');
const fields={temperature:1,humidity:2,pressure:3};
// Names are presentation only. Keep the original two feeds and logs intact.
const dataDir=dirname(process.env.OUTDOOR_FILE||file('outdoor-history.jsonl'));
const configPath=join(dataDir,'devices.json');
let feeds=new Map();
let config={version:0,temperatureUnit:'F',devices:[{id:'outdoor',name:'Outdoor'},{id:'indoor',name:'Indoor'}]};
function temperatureUnit(unit='F'){
 if(unit!=='F'&&unit!=='C')throw Error('Choose Fahrenheit or Celsius.');
 return unit;
}
let configError=false;
function validate(devices,loading=false){
 if(!Array.isArray(devices)||devices.length<2||devices.length>16)throw Error('Choose between 2 and 16 devices.');
 const names=new Set(),addresses=new Set(Object.values(primary)),ids=new Set();
 return devices.map(({id,name,address},index)=>{
  if(typeof name!=='string'||!name.trim()||name.length>20||/[\x00-\x1f]/.test(name))throw Error('Use 1–20 characters for each name.');
  name=name.trim();
  if(names.has(name.toLowerCase()))throw Error('Give each device a different name.');
  names.add(name.toLowerCase());
  if(index<2){
   if(id!==Object.keys(primary)[index])throw Error('Keep both original sensors.');
   return {id,name};
  }
  if(!loading&&!id)id=randomUUID();
  else if(typeof id!=='string'||!/^[-a-f0-9]{36}$/.test(id)||(!loading&&!feeds.has(id)))throw Error('Unknown sensor.');
  if(ids.has(id))throw Error('Duplicate sensor.');
  ids.add(id);
  const prefix=primary.outdoor.split('.').slice(0,3).join('.')+'.';
  if(typeof address!=='string'||!isIPv4(address)||!address.startsWith(prefix)||
    !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address)||/\.(0|255)$/.test(address)||address===host)
   throw Error('Use a local sensor address on the outdoor sensor’s network.');
  if(addresses.has(address))throw Error('That address is already in use.');
  addresses.add(address);
  return {id,name,address};
 });
}
function stationLocation(value){
 if(value==null)return null;
 const {latitude,longitude}=value;
 if(!Number.isFinite(latitude)||Math.abs(latitude)>90||!Number.isFinite(longitude)||Math.abs(longitude)>180)
  throw Error('Enter a valid latitude and longitude.');
 const name=typeof value.name==='string'?value.name.trim().slice(0,120):'';
 return {latitude,longitude,name};
}
async function findLocations(query){
 if(!/^\d{5}$|^[\p{L} .’'-]+, [\p{L} .'-]+$/u.test(query)||query.length>100)return [];
 const url=new URL('https://geocoding-api.open-meteo.com/v1/search');
 url.search=new URLSearchParams({name:query,countryCode:'US',count:8});
 const response=await fetch(url.href,{signal:AbortSignal.timeout(7000),redirect:'error'});
 if(!response.ok)throw Error('Lookup unavailable');
 const {results=[]}=await response.json();
 return results.filter(r=>r.admin1&&r.country_code==='US'&&(!/^\d/.test(query)||r.postcodes?.includes(query)))
  .map(r=>stationLocation({name:r.name+', '+r.admin1,latitude:r.latitude,longitude:r.longitude}));
}
function configure(next){
 const updated=new Map();
 for(const {id,address} of next.devices.slice(2)){
  const old=feeds.get(id);
  const sensor=old?.address===address?old.sensor:station(address,join(dataDir,id+'-history.jsonl'),'extra');
  updated.set(id,{address,sensor});
 }
 return updated;
}
function activate(next,updated){
 config=next;
 for(const [id,feed] of feeds)if(updated.get(id)?.sensor!==feed.sensor)feed.sensor.stop();
 for(const [id,feed] of updated){
  if(feeds.get(id)?.sensor!==feed.sensor)void feed.sensor.poll();
 }
 feeds=updated;
}
try{
 const saved=JSON.parse(readFileSync(configPath,'utf8'));
 if(!Number.isSafeInteger(saved.version)||saved.version<0)throw Error('Invalid settings version');
 const next={version:saved.version,devices:validate(saved.devices,true),location:stationLocation(saved.location),
  temperatureUnit:temperatureUnit(saved.temperatureUnit)};
 activate(next,configure(next));
}catch(e){
 if(e.code!=='ENOENT'){configError=true;console.warn('Check devices.json and sensor logs',e.message)}
}
function deviceStatus(){
 return {...config,configError,devices:config.devices.map(device=>{
  const sensor=feeds.get(device.id)?.sensor;
  return sensor?{...device,live:sensor.live,storageOK:sensor.storageOK}:device;
 })};
}
async function saveDevices(req,send){
 if(req.headers['x-station-settings']!=='1'||req.headers['sec-fetch-site']==='cross-site')return send(403,'text/plain','Forbidden');
 if(configError)return send(503,'text/plain','Check the saved device configuration on the hub.');
 let next;
 try{
  let body='';
  req.setEncoding('utf8');
  for await(const chunk of req){
   body+=chunk;
   if(body.length>8192)return send(413,'text/plain','Settings too large.');
  }
  const input=JSON.parse(body);
  if(input.version!==config.version)return send(409,'text/plain','Settings changed. Reopen Settings and try again.');
  next={version:config.version+1,devices:validate(input.devices),
   temperatureUnit:input.temperatureUnit===undefined?config.temperatureUnit:temperatureUnit(input.temperatureUnit),
   location:input.location===undefined?config.location:stationLocation(input.location)};
 }catch(e){return send(400,'text/plain',e.message)}
 try{
  const updated=configure(next);
  writeFileSync(configPath+'.tmp',JSON.stringify(next));
  renameSync(configPath+'.tmp',configPath);
  activate(next,updated);
  send(200,'application/json',JSON.stringify(deviceStatus()));
 }catch{return send(500,'text/plain','Could not save settings. Check hub storage.')}
}
const duration=n=>Math.floor(n/60)+'h '+String(n%60).padStart(2,'0')+'m';
let weather,firstPoll,values={},checked=0;
async function refresh(){
 await outdoor.poll();
 const current=outdoor.live;
 const now=Date.now(),cutoff=now-30*day;
 if(current){
  const {time,f,rh,hpa,freeze,longest}=current;
  checked=time;
  const reading=value=>({time,value});
  values={temperature:reading(f),humidity:reading(rh),pressure:reading(hpa),
    'freeze-duration':reading(freeze),'freeze-time':reading(duration(freeze))};
  if(longest!==null)values['longest-freeze']=reading(duration(longest));
 }
 const temperatures=outdoor.points(1,cutoff),counters=outdoor.points(4,cutoff);
 const recent=points=>points.filter(([t])=>t>=now-day);
 weather={values,checked,problem:current?'':'Outdoor sensor unavailable',storageOK:outdoor.storageOK,
  history:recent(temperatures),humidityHistory:outdoor.points(2,now-day),pressureHistory:outdoor.points(3,now-day),
  freezeHistory:recent(counters),log:summarize(temperatures,counters,now,!!current),backfill:'ready'};
}
const server=createServer(async (req,res)=>{
 const send=(code,type,data)=>{res.writeHead(code,{'Content-Type':type,'Cache-Control':type==='image/png'?'private, max-age=3600':'no-store','Content-Security-Policy':"default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'",'X-Content-Type-Options':'nosniff'});res.end(data)};
 if(req.headers.host!==host+':'+port)return send(403,'text/plain','Forbidden');
 if(req.method==='POST'&&req.url==='/api/devices')return saveDevices(req,send);
 if(req.method==='POST'&&req.url==='/api/install'&&canInstall){
  // A custom header requires cross-origin preflight, which this server rejects.
  const target=req.headers['x-station-install'];
  if(!target||req.headers['sec-fetch-site']==='cross-site')return send(403,'text/plain','Forbidden');
  try{
   const dir=await updates.prepare(target,'/releases');
   if(!dir)return send(409,'text/plain','Update changed or already in progress');
   send(202,'text/plain','Restarting');
   process.send({name:basename(dir)});
  }catch(error){
   console.warn('Update failed',error.message);
   send(502,'text/plain','Download or verification failed');
  }
  return;
 }
 if(req.method!=='GET')return send(403,'text/plain','Forbidden');
 const json=data=>send(200,'application/json',JSON.stringify(data));
 if(req.url.startsWith('/api/locations?')){
  const query=new URLSearchParams(req.url.split('?')[1]).get('q')||'';
  try{return json(await findLocations(query))}
  catch{return send(502,'text/plain','Location search unavailable. Try again or enter coordinates.')}
 }
 if(req.url==='/api/updates/check'){
  await updates.check(true);
  return json({revision,update:updates.notice,updateInfo:updates.info});
 }
 if(req.url.startsWith('/api/'))await firstPoll;
 if(req.url==='/api/indoor'){
  const cutoff=Date.now()-day;
  return json({...indoor.live,storageOK:indoor.storageOK,rows:indoor.rows.filter(r=>r[0]>=cutoff)});
 }
 if(req.url==='/api/weather')return json({...weather,settings:deviceStatus(),revision,canInstall,failedUpdate:process.env.FAILED_UPDATE,update:updates.notice,updateInfo:updates.info});
 const extra=req.url.match(/^\/api\/history\/([-a-f0-9]{36})\/(temperature|humidity|pressure)$/);
 if(extra&&feeds.has(extra[1]))return json({points:feeds.get(extra[1]).sensor.points(fields[extra[2]],Date.now()-30*day),backfill:'ready'});
 const chart=req.url.match(/^\/api\/history\/(indoor-)?(temperature|humidity|pressure)$/);
 if(chart){
  const source=chart[1]?indoor:outdoor;
  return json({points:source.points(fields[chart[2]],Date.now()-30*day),backfill:'ready'});
 }
 if(Object.hasOwn(types,req.url)){
  try{return send(200,types[req.url],readFileSync(file('public'+(req.url==='/'?'/index.html':req.url))))}catch{}
 }
 send(404,'text/plain','Not found');
});
function open(){if(process.argv.includes('--open')&&process.platform==='win32')spawn('explorer.exe',[home],{windowsHide:true,stdio:'ignore'}).unref()}
server.on('error',e=>{if(e.code==='EADDRINUSE'){open();process.exit(0)}throw e});
server.listen(port,process.env.STATION_BIND || host,()=>{
 port=server.address().port;
 home='http://'+host+':'+port;
 console.log('Mountain Lodge  '+home);
 firstPoll=Promise.all([indoor.poll(),refresh()]);
 void updates.check();
 setInterval(updates.check,300000);
 setInterval(indoor.poll,15000);
 setInterval(()=>{for(const {sensor} of feeds.values())void sensor.poll()},15000);
 setInterval(refresh,15000);
 open();
});
