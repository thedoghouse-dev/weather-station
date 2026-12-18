import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {summarize} from './freeze.mjs';
import {updateChecker,installedRevision} from './updates.mjs';
import {basename} from 'node:path';
const revision=installedRevision(),updates=updateChecker(revision,fetch,process.send?'/data/dashboard-version.json':null);
const canInstall=!!process.send&&!!revision;
const file = name => fileURLToPath(new URL(name,import.meta.url));
const port = 8732, host = process.env.STATION_HOST || '127.0.0.1', home = 'http://'+host+':'+port;
const types={'/':'text/html; charset=utf-8','/style.css':'text/css','/app.js':'text/javascript','/range.png':'image/png'};
import {station,day} from './station.mjs';
const indoor=station(process.env.INDOOR_HOST||'10.0.0.12',process.env.INDOOR_FILE||file('indoor-history.jsonl'));
const outdoor=station(process.env.OUTDOOR_HOST||'10.0.0.7',process.env.OUTDOOR_FILE||file('outdoor-history.jsonl'),true);
const fields={temperature:1,humidity:2,pressure:3};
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
 if(req.url==='/api/updates/check'){
  await updates.check(true);
  return json({revision,update:updates.notice,updateInfo:updates.info});
 }
 if(req.url.startsWith('/api/'))await firstPoll;
 if(req.url==='/api/indoor'){
  const cutoff=Date.now()-day;
  return json({...indoor.live,storageOK:indoor.storageOK,rows:indoor.rows.filter(r=>r[0]>=cutoff)});
 }
 if(req.url==='/api/weather')return json({...weather,revision,canInstall,failedUpdate:process.env.FAILED_UPDATE,update:updates.notice,updateInfo:updates.info});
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
 console.log('Mountain Lodge  '+home);
 firstPoll=Promise.all([indoor.poll(),refresh()]);
 void updates.check();
 setInterval(updates.check,300000);
 setInterval(indoor.poll,15000);
 setInterval(refresh,15000);
 open();
});
