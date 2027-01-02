const $=s=>document.querySelector(s);
let settings,extraChart;
// Sensor feeds and archives always use Fahrenheit. Convert only for display.
let tempUnit='°F',freezing=32;
function temperature(f){
 return freezing===0&&Number.isFinite(f)?(f-32)*5/9:f;
}
function displaySeries(rows){
 return freezing===0?rows.map(([t,f])=>[t,temperature(f)]):rows;
}
function usesDegrees(key){return key==='temperature'||key==='dewpoint'}
function displayValue(key,value){
 return usesDegrees(key)?temperature(value):value;
}
let outsideName='Outdoor',insideName='Indoor';
// Stable IDs select the physical feeds. Location only determines grouping.
const rotating={inside:null,outside:null};
function sensorRoom(indoor){
 const name=(indoor?rotating.inside:rotating.outside)?.name;
 return name||'No sensor';
}
function sensorSubtitle(indoor){
 const name=sensorRoom(indoor);
 return (indoor?/^(inside|indoor)$/i:/^(outside|outdoor)$/i).test(name)?'':name;
}
function sensorReading(device,now){
 if(!device)return null;
 if(device.id==='indoor')return currentRoom(now);
 if(device.id==='outdoor'){
  if(!outdoorOnline(now))return null;
  const v=weather.values;
  return {time:v.temperature.time,f:v.temperature.value,rh:v.humidity?.value,hpa:v.pressure?.value,dewpoint:v.dewpoint?.value};
 }
 const age=now-device.live?.time;
 return age>=-60000&&age<45000&&Number.isFinite(device.live?.f)?device.live:null;
}
function sensorSeries(device,metric='temperature'){
 if(!device)return [];
 if(device.id==='indoor')return indoorRecent[metric]||[];
 if(device.id==='outdoor')return weather?.[charts[metric].field]||[];
 const key=device.id+'/'+metric;
 loadArchive(key);
 return archives.get(key)?.points||[];
}
function sensorHistory(device,key){
 if(!device)return;
 if(device.id==='indoor')openSimpleHistory('indoor-'+key);
 else openSimpleHistory(key,device.id==='outdoor'?null:device);
}
function rotateSensors(now,advance=false){
 if(!settings)return;
 for(const group of ['inside','outside']){
  const assigned=settings.devices.filter(d=>d.displayGroup===group);
  const choices=assigned.filter(d=>sensorReading(d,now));
  const index=choices.findIndex(d=>d.id===rotating[group]?.id);
  rotating[group]=choices[index<0?0:advance?(index+1)%choices.length:index]??assigned[0]??null;
 }
}
const fmt=options=>new Intl.DateTimeFormat('en-US',{timeZone:'America/Denver',...options});
const dayStamp=fmt({month:'short',day:'numeric'});
const time=fmt({hour:'numeric',minute:'2-digit'}),date=fmt({weekday:'long',month:'short',day:'numeric'});
let weather=null,failed=false,hours=Number(localStorage.range)||3,points=[],xPos,plotWidth;
if(![3,6,12,24,168,720].includes(hours))hours=3;
function outdoorOnline(now){
 const t=weather?.values?.temperature?.time;
 return !!(t&&!failed&&!weather.problem&&now-t<180000&&now-t>=-60000);
}
function clock(advance=false){
 const now=Date.now();
 const previousInside=rotating.inside?.id,previousOutside=rotating.outside?.id;
 rotateSensors(now,advance);
 const changed=previousInside!==rotating.inside?.id||previousOutside!==rotating.outside?.id;
 if(changed&&(comparing||differenceMode))selectChart(selected,comparing,differenceMode);
 if(summaryDay!==ordinal(now))updateToday(now);
 $('#clock').textContent=time.format(now);
 $('#date').textContent=date.format(now);
 updateRoomWarning(now);
 updateSky(now);
 const live=outdoorOnline(now);
 if(!gazette.hidden)renderGazette(now);
 else if(!departures.hidden)renderDepartures(now);
 else if(!astrology.hidden)renderAstrology(now);
 else if(!almanac.hidden)renderAlmanac(now);
 else if(!field.hidden)renderField(now);
 else if(!observatory.hidden)renderObservatory(now);
 else if(!glass.hidden)renderGlass(now);
 else if(!alpine.hidden)renderAlpine(now);
 else if(!midnight.hidden)renderNight(now);
 else if(!$('#simple').hidden)updateSimple(now,live);
 else renderReadings(now,live);
}
let displayedVersion,installing=false;
const updateDialog=$('#updateInfo'),installButton=$('#install'),cancelInstall=$('#cancelInstall');
const installStatus=$('#installStatus');
const checkButton=$('#checkUpdate');
let checking=false;
function openVersions(){
 if(!weather||updateDialog.open)return;
 if(!installing&&!checking)reviewUpdate(weather.update);
 showTimedHistory(updateDialog);
}
const menu=$('#dashboardMenu'),toggle=$('#menuToggle'),panel=$('#menuPanel');
function setMenu(open){
 panel.hidden=!open;
 toggle.setAttribute('aria-expanded',String(open));
}
toggle.onclick=()=>setMenu(panel.hidden);
function dismissMenu(){
 setMenu(false);
 toggle.focus({preventScroll:true});
}
menu.addEventListener('keydown',event=>{
 if(event.key==='Escape'&&!panel.hidden)dismissMenu();
});
for(const event of ['pointerdown','focusin'])document.addEventListener(event,e=>{
 if(!panel.hidden&&!menu.contains(e.target))setMenu(false);
});
$('#about').onclick=()=>{dismissMenu();openVersions()};
checkButton.onclick=async()=>{
 if(checking||installing)return;
 checking=checkButton.disabled=true;
 checkButton.textContent='Checking…';
 installButton.hidden=true;
 installStatus.textContent='';
 try{
  const response=await fetch('/api/updates/check',{cache:'no-store',signal:AbortSignal.timeout(46000)});
  if(!response.ok)throw Error();
  const result=await response.json();
  if(result.revision!==displayedVersion){location.reload();return}
  Object.assign(weather,result);
  showUpdate(result.update);
  reviewUpdate(result.update);
 }catch{
  reviewUpdate(weather.update);
  installStatus.textContent='The dashboard did not answer. Retry the update check.';
  checkButton.textContent='Retry check';
 }finally{
  checking=false;
  checkButton.disabled=!weather.revision;
 }
};
function previewChanges(notice,version,availableVersion){
 const panel=$('#updatePreview');
 panel.hidden=!notice;
 if(!notice)return;
 const patch=v=>Number(v?.split('.')[2]);
 const notes=(notice.notes||[]).filter(n=>patch(n.version)>patch(version)&&patch(n.version)<=patch(availableVersion));
 const complete=notes.length>0&&notes.length===patch(availableVersion)-patch(version)
   &&notes.every((n,i)=>patch(n.version)===patch(availableVersion)-i);
 const list=panel.querySelector('ol');
 list.replaceChildren();
 const items=complete?notes:(notice.summaries||[]).map(text=>({text}));
 for(const item of items){
  const row=document.createElement('li');
  if(item.version){
   const label=document.createElement('b');
   label.textContent=item.version;
   row.append(label);
  }
  row.append(item.text);
  list.append(row);
 }
 const summary=!items.length?'Preview unavailable.':
   !complete&&items.length<notice.ahead?'Showing the latest changes.':'';
 panel.querySelector('p').textContent=summary&&!hubScreen?summary+' See GitHub for the full list.':summary;
}
const backupDate=fmt({month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'});
const backupNames={usb:'USB flash drive',network:'Network server'};
function showBackups(status){
 const mode=settings?.backupMode;
 if(status?.mode&&mode==='disabled')status=null;
 const pending=status?.mode&&mode!==status.mode;
 $('#backupTitle').textContent=status?.mode?'Backup status · '+backupNames[mode]:'Backup status';
 $('#backupStatus').hidden=!status;
 if(!status)return;
 const {delivered,queued,checked,stale,snapshotFailed}=status;
 const unavailable=pending||status.unavailable;
 $('#backupTime').textContent=unavailable?'—':delivered?backupDate.format(delivered):'None yet';
 $('#backupCount').textContent=unavailable?'—':String(queued);
 $('#backupCheck').textContent=unavailable?'':'Last checked '+backupDate.format(checked);
 $('#backupNote').textContent=pending?'Waiting for the next backup check.':unavailable?'Backup status unavailable.':
  stale?'Backup checks are overdue. These are the last reported values.':
  snapshotFailed?'The latest backup could not be created.':
  status.deliveryFailed&&mode==='usb'?'Check that the paired USB drive is connected, writable and has space. Retrying automatically.':
  queued?'Waiting for delivery. The station retries automatically.':'';
}
function reviewUpdate(notice){
 const {status,lastChecked,version,availableVersion}=weather.updateInfo||{};
 $('#stationEdition').textContent=weather.edition==='standard'?'Standard Edition':'Special Edition';
 const channel=weather.updateInfo?.channel;
 $('#releaseChannel').textContent=channel==='stable'?'Update channel · Stable':channel==='preview'?'Update channel · Preview':'';
 previewChanges(notice,version,availableVersion);
 $('#installedVersion').textContent=version||(status==='checking'?'Checking…':'Unavailable');
 $('#lastChecked').textContent=lastChecked?'Last checked '+date.format(lastChecked)+' · '+time.format(lastChecked)+' MT':'';
 $('#updateTitle').textContent=notice?'Update available':'About this station';
 $('#versionInfo').textContent=({
  manual:'Updates are installed manually on this station.',
  checking:'Checking GitHub…',current:'Your dashboard is up to date.',
  offline:weather.updateInfo?.error||'Could not reach GitHub. Try again later.',
  different:'This version differs from main. Installation is unavailable.',
  unknown:'The installed version could not be identified.'
 })[status]||'Check GitHub for a newer version.';
 checkButton.hidden=status==='manual';
 checkButton.textContent=status==='offline'?'Retry check':'Check for updates';
 checkButton.disabled=checking||!weather.revision;
 $('#updateDetails').hidden=!notice;
 installButton.hidden=cancelInstall.hidden=true;
 installStatus.textContent='';
 if(!notice)return;
 const {installed,target,ahead}=notice;
 const label=availableVersion?'version '+availableVersion:'the latest update';
 $('#versionInfo').textContent=(status==='offline'?'Last known update · ':'')+(availableVersion?'Available version '+availableVersion:'Update available')+' · '+ahead+' new commit'+(ahead===1?'':'s');
 // The kiosk has no tab controls for returning from an external site.
 const changes=$('#updateDetails a');
 changes.hidden=hubScreen;
 if(hubScreen)changes.removeAttribute('href');
 else changes.href='https://github.com/thedoghouse-dev/weather-station/compare/'+installed+'...'+target;
 installStatus.textContent=weather.canInstall?(weather.updateInfo?.error||''):'This station needs a manual installation.';
 installButton.hidden=!weather.canInstall;
 installButton.textContent='Install update';
 cancelInstall.hidden=true;
 cancelInstall.onclick=()=>reviewUpdate(notice);
 installButton.onclick=()=>{
  checkButton.hidden=true;
  installStatus.textContent='Install '+label+' now? The dashboard will restart briefly for everyone.';
  cancelInstall.hidden=false;
  installButton.textContent='Confirm install';
  installButton.onclick=()=>installUpdate(target);
 };
}
async function installUpdate(target){
 if(installing)return;
 installing=true;
 installButton.hidden=cancelInstall.hidden=true;
 checkButton.hidden=true;
 installStatus.textContent='Verifying and downloading the update… The hub will retry temporary failures automatically.';
 try{
  const res=await fetch('/api/install',{method:'POST',headers:{'X-Station-Install':target},signal:AbortSignal.timeout(150000)});
  if(res.status===409)throw Error('The update changed or is already installing. Check for updates again.');
  if(res.status===403)throw Error('Installation was blocked. Open the dashboard on the hub and check again.');
  if(res.status!==202){
   const result=await res.json().catch(()=>null);
   installStatus.textContent=(result?.error||'The update could not be verified.')+' Your current version is still running.';
   checkButton.hidden=false;
   installButton.hidden=false;
   installButton.textContent='Retry install';
   // Retry only the already confirmed target. The server rechecks approval.
   installButton.onclick=()=>installUpdate(target);
   return;
  }
  installStatus.textContent='Restarting the dashboard…';
  for(let i=0;i<30;i++){
   await new Promise(resolve=>setTimeout(resolve,1000));
   const state=await fetch('/api/weather',{signal:AbortSignal.timeout(3500)}).then(r=>r.json()).catch(()=>null);
   if(state?.revision===target){location.reload();return}
   if(state?.failedUpdate===target)throw Error('Startup check failed. The previous version was restored.');
  }
  throw Error('Waiting for the station. Refresh to check its status.');
 }catch(error){
  installStatus.textContent=error.name==='TimeoutError'||error instanceof TypeError?
   'The dashboard stopped responding. Check its status before trying again.':error.message;
  checkButton.hidden=false;
  checkButton.textContent='Retry check';
 }finally{installing=false}
}
function showUpdate(notice){
 if(installing)return;
 if(displayedVersion&&weather.revision&&displayedVersion!==weather.revision){location.reload();return}
 displayedVersion=weather.revision;
 const dialog=$('#updateInfo');
 showBackups(weather.backup);
 const version=weather.updateInfo?.version;
 $('#about span').textContent=notice?'Update available':version?'v'+version:'Updates';
 menu.classList.toggle('hasUpdate',!!notice);
 toggle.setAttribute('aria-label',notice?'Dashboard menu, update available':'Dashboard menu');
 if(dialog.open&&!checking&&cancelInstall.hidden&&!installStatus.textContent){
  reviewUpdate(notice);
 }
}
async function poll(){
 try{
  const response=await fetch('/api/weather',{signal:AbortSignal.timeout(8000)});
  if(!response.ok)throw Error();
  weather=await response.json(); failed=false;
  if(hubScreen&&weather.features?.agenda&&!agendaStarted){
   agendaStarted=true;
   setupAgenda();
  }
  if(weather.settings)applyDevices(weather.settings);
  showUpdate(weather.update);
  updateToday(Date.now());
  draw();
 }catch{failed=true}
 clock();if($('#freezes').open)renderFreezes();setTimeout(poll,15000);
}
const svg=$('#chart'),plot=$('#plot');
const charts={
 temperature:{title:'Temperature',field:'history',unit:'°F',digits:1,axis:'°',scale:1},
 humidity:{title:'Humidity',field:'humidityHistory',unit:'%',digits:1,axis:'%',scale:1},
 dewpoint:{title:'Dew point',field:'dewpointHistory',unit:'°F',digits:1,axis:'°',scale:1},
 pressure:{title:'Pressure',field:'pressureHistory',unit:' hPa',digits:1,axis:'',scale:10}
};
const graphTypes={...charts};
const indoorRecent={};
let indoorLoaded=false,indoorSaved=true,indoorLiveTime=0;
let indoorLive;
function currentRoom(now){
 const age=now-indoorLiveTime;
 return age>=-60000&&age<45000?indoorLive:null;
}
function updateRoomWarning(now){
 const limit=settings?.indoorLowF;
 const sensors=(settings?.devices||[]).filter(d=>d.displayGroup==='inside');
 const readings=sensors.map(d=>({name:d.name,f:sensorReading(d,now)?.f}));
 const cold=readings.filter(d=>Number.isFinite(d.f)&&d.f<=limit).sort((a,b)=>a.f-b.f);
 const missing=!cold.length&&readings.some(d=>!Number.isFinite(d.f));
 let message='';
 if(Number.isFinite(limit)){
  const degrees=value=>temperature(value).toFixed(1)+tempUnit;
  if(cold.length)message=cold[0].name+' · Low indoor temperature · '+degrees(cold[0].f)+' · Limit '+degrees(limit)+(cold.length>1?' · +'+(cold.length-1)+' more':'');
  else if(missing)message=readings.find(d=>!Number.isFinite(d.f)).name+' · Temperature unavailable · Warning paused for this sensor';
  else if(!sensors.length)message='No Inside sensors · Low warning paused';
 }
 const el=$('#roomWarning');
 if(el.textContent!==message)el.textContent=message;
 el.hidden=!message;
 el.classList.toggle('unavailable',missing);
}
const differences=[
 ['temperature','f','#diffTemp',null,'warmer','cooler'],
 ['humidity','rh','#diffHumidity',' pts','higher','lower'],
 ['dewpoint','dewpoint','#diffDew',null,'higher','lower'],
 ['pressure','hpa','#diffPressure',' hPa','higher','lower']
];
function updateDifferences(now){
 const out=sensorReading(rotating.outside,now),room=sensorReading(rotating.inside,now);
 const outsideName=sensorRoom(false),insideName=sensorRoom(true);
 $('#deltaNames').textContent=insideName+' − '+outsideName;
 for(const [key,field,id,suffix,above,below] of differences){
  const unit=suffix??tempUnit;
  const inside=room?.[field],el=$(id);
  const available=Number.isFinite(inside)&&Number.isFinite(out?.[field])&&Math.abs(out.time-room.time)<=90000;
  if(!available){
   el.textContent='—';
   el.title='Waiting for recent readings from both stations';
   continue;
  }
  const delta=Number(displayValue(key,inside).toFixed(1))-Number(displayValue(key,out[field]).toFixed(1));
  const magnitude=Math.abs(delta).toFixed(1);
  const direction=delta>0?above:below;
  el.textContent=(delta>0?'+':delta<0?'−':'')+magnitude+(key==='humidity'?' pts':'');
  el.title=delta===0?'Both readings match':insideName+' is '+magnitude+
   (key==='humidity'?' percentage points':unit)+' '+direction+' than '+outsideName;
 }
}
for(const [metric,chart] of Object.entries(charts)){
 graphTypes['indoor-'+metric]={...chart,title:'Indoor '+chart.title.toLowerCase(),metric,digits:1,scale:10};
}
let selected='temperature';
const picker=$('#trendPicker');
const periods=[...picker.querySelectorAll('#periods button')];
let trendHours=Number(localStorage.trendHours);
if(!periods.some(b=>Number(b.value)===trendHours))trendHours=1;
function openPeriods(e){
 e.stopPropagation();
 picker.returnValue='';
 for(const b of periods)b.setAttribute('aria-pressed',Number(b.value)===trendHours);
 picker.showModal();
 picker.querySelector('[aria-pressed=true]').focus();
}
$('#trendPeriod').onclick=openPeriods;
picker.onclose=()=>{
 if(!picker.returnValue)return;
 trendHours=Number(picker.returnValue);
 localStorage.trendHours=trendHours;
 clock();
};
// Compare five-minute means independently of the graph range.
const thresholds={temperature:0.5,humidity:2,dewpoint:0.5,pressure:0.3};
const arrows={rising:'↑',falling:'↓',steady:'→',unavailable:'–'};
function periodTrend(key,series,stamp,now,period){
 if(!stamp||now-stamp>=180000||stamp-now>60000)return null;
 const recent=[],prior=[],offset=period*3600000;
 function collect(points,before){
  for(let i=points.length-1;i>=0;i--){
   const [t,v]=points[i],age=stamp-t;
   if(age>=offset+300000)break;
   if(t>=before||age<0||!Number.isFinite(v))continue;
   if(age<300000)recent.push(v);
   else if(age>=offset)prior.push(v);
  }
 }
 collect(series,Infinity);
 // The live feed stops at 24 hours, partway through the earlier window.
 if(period===24){
  loadArchive(key);
  collect(archives.get(key)?.points||[],series[0]?.[0]??Infinity);
 }
 if(recent.length<3||prior.length<3)return null;
 const mean=list=>list.reduce((sum,v)=>sum+v,0)/list.length;
 const change=mean(recent)-mean(prior);
 const threshold=thresholds[graphTypes[key].metric||key];
 const direction=Math.abs(change)+1e-9<threshold?'steady':change>0?'rising':'falling';
 const factor=usesDegrees(graphTypes[key].metric||key)&&freezing===0?5/9:1;
 const magnitude=(Math.abs(change)*factor+1e-9).toFixed(1);
 const sign=magnitude==='0.0'?'':change>0?'+':'−';
 return {direction,delta:sign+magnitude};
}
const dataTable=$('#dataTable tbody'),statsBody=$('#dayStats tbody');
const sampleTime=fmt({hour:'numeric',minute:'2-digit',second:'2-digit'});
const primaryKey=(index,key)=>index===1?'indoor-'+key:key;
function buildRows(){
 dataTable.replaceChildren();
 settings.devices.forEach((device,index)=>{
  const row=dataTable.insertRow(),head=document.createElement('th');
  head.scope='row';
  head.textContent=device.name;
  head.append(' · '+(device.displayGroup==='inside'?'Inside':'Outside'));
  head.append(document.createElement('span'));
  row.append(head);
  for(const [key] of differences){
   const button=document.createElement('button');
   button.innerHTML='<b>—</b><span></span>';
   button.dataset.reading=primaryKey(index,key);
   button.setAttribute('aria-controls','plot');
   button.onclick=()=>{
    extraChart=index>1?settings.devices.find(d=>d.id===device.id):null;
    selectChart(button.dataset.reading,false);
   };
   row.insertCell().append(button);
  }
 });
}
function dataSelection(){
 const key=graphTypes[selected].metric||selected;
 const id=extraChart?.id||(graphTypes[selected].metric?'indoor':'outdoor');
 return {key,id};
}
function renderReadings(now,live){
 if(!settings)return;
 const active=dataSelection();
 let count=0;
 $('#dataUnit').textContent=$('#dewUnit').textContent=tempUnit;
 $('#trendPeriod').textContent=trendHours+'h trends';
 settings.devices.forEach((device,index)=>{
  const row=dataTable.rows[index];
  const outside=index===0,inside=index===1;
  const data=inside?indoorLive:device.live;
  const stamp=outside?weather?.values.temperature?.time:data?.time;
  const online=outside?live:!!(stamp&&now-stamp<45000&&now-stamp>=-60000);
  const saved=outside?weather?.storageOK:inside?indoorSaved:device.storageOK;
  if(online)count++;
  row.classList.toggle('online',!!online);
  row.cells[0].querySelector('span').textContent=saved===false?'Check storage':online?sampleTime.format(stamp):'Offline';
  differences.forEach(([key,field],i)=>{
   const button=row.cells[i+1].firstChild;
   const raw=outside?weather?.values[key]?.value:data?.[field];
   const valid=online&&Number.isFinite(raw);
   const value=valid?displayValue(key,raw).toFixed(1):'—';
   const series=outside?weather?.[charts[key].field]:inside?indoorRecent[key]:null;
   const trend=valid&&series?periodTrend(button.dataset.reading,series,stamp,now,trendHours):null;
   button.querySelector('b').textContent=value;
   button.querySelector('span').textContent=trend?arrows[trend.direction]+' '+trend.delta:'';
   button.title=device.name+' · '+charts[key].title+' '+value+charts[key].unit+
    (trend?' · '+trendHours+'h change '+trend.delta+(key==='humidity'?' pts':charts[key].unit):'')+' · Show history';
   button.setAttribute('aria-label',button.title);
   button.setAttribute('aria-pressed',!differenceMode&&key===active.key&&(comparing?Object.values(rotating).includes(device):device.id===active.id));
  });
 });
 $('#dataCount').textContent=count+' / '+settings.devices.length+' online';
 updateDifferences(now);
 $('#deltaNames').closest('tr').hidden=!rotating.inside||!rotating.outside;
 for(const [key,,selector] of differences)$(selector).setAttribute('aria-pressed',differenceMode&&key===active.key);
 $('#current').textContent=live?weather.values['freeze-time']?.value??'—':'—';
 $('#longest').textContent=live?weather.values['longest-freeze']?.value??'—':'—';
}
function comparisonKeys(){
 const kind=graphTypes[selected].metric||selected;
 return [kind,'indoor-'+kind];
}
let comparing=false,comparison=[],differenceMode=false;
const historyDialog=$('#simpleHistory'),historyPanel=$('.history');
let savedGraph=null;
function pairLabels(){
 return {insideName:sensorRoom(true),outsideName:sensorRoom(false)};
}
$('#compare').onclick=()=>selectChart(selected,!comparing);
function selectChart(name,both=localStorage.compareReadings==='true',difference=false){
 selected=name;
 if(settings&&(!rotating.inside||!rotating.outside))both=difference=false;
 differenceMode=difference;
 comparing=!difference&&both;
 if(!savedGraph){
  if(extraChart)localStorage.chartDevice=extraChart.id;
  else if(settings)localStorage.removeItem('chartDevice');
  localStorage.chart=name;
  localStorage.differenceMode=String(difference);
  if(!difference)localStorage.compareReadings=String(comparing);
 }else if(savedGraph){
  $('#historyStation').textContent=comparing?sensorRoom(true)+' & '+sensorRoom(false):extraChart?.name??(graphTypes[name].metric?insideName:outsideName);
 }
 const keys=comparisonKeys(),chart=charts[keys[0]];
 $('#compare').hidden=!rotating.inside||!rotating.outside;
 historyPanel.classList.toggle('namedChart',!!graphTypes[name].metric||outsideName!=='Outdoor');
 const pairLabel=sensorRoom(true)+' and '+sensorRoom(false)+' '+chart.title.toLowerCase();
 $('#compare').setAttribute('aria-label','Compare '+pairLabel);
 $('#compare').setAttribute('aria-pressed',comparing);
 const title=chart.title+(difference?' difference':' history');
 $('#seriesName').textContent=difference?sensorRoom(true)+' − '+sensorRoom(false):comparing?'Comparison':extraChart?.name??(graphTypes[name].metric?insideName:outsideName);
 historyPanel.querySelector('h2').textContent=title;
 svg.setAttribute('aria-label',difference?title+', '+sensorRoom(true)+' minus '+sensorRoom(false)+' in '+(name==='humidity'?'percentage points':chart.unit.trim()):(comparing?pairLabel:$('#seriesName').textContent+' '+title)+' in '+chart.unit.trim());
 if(!savedGraph&&settings){renderReadings(Date.now(),outdoorOnline(Date.now()));updateToday(Date.now())}
 draw();
}
function clearHover(){$('#cursor').hidden=$('output').hidden=true}
const archives=new Map();
async function loadArchive(name){
 const cached=archives.get(name);
 if(cached?.loading||cached?.retry>Date.now())return;
 const entry={...cached,loading:true};
 archives.set(name,entry);
 try{
  const response=await fetch('/api/history/'+name,{signal:AbortSignal.timeout(12000)});
  if(!response.ok)throw Error();
  const data=await response.json();
  entry.points=data.points;
  entry.state=data.backfill;
 }catch{entry.state='partial'}
 entry.loading=false;
 entry.retry=Date.now()+(name.includes('/')?60000:entry.state==='ready'?300000:10000);
 if(!almanac.hidden&&name.endsWith('temperature'))renderAlmanac(Date.now());
 if(extraChart&&name.startsWith(extraChart.id+'/')){
  if(name===extraChart.id+'/'+selected)draw();
  updateToday(Date.now());
 }
 if(Object.values(rotating).some(d=>d&&name.startsWith(d.id+'/'))){
  if(!field.hidden)renderField(Date.now());
  else if(name.endsWith('/temperature')){
   if(!glass.hidden)renderGlass(Date.now());
   else if(!midnight.hidden)renderNight(Date.now());
   else drawTemperatureTrend(Date.now());
  }
  if(comparing||differenceMode)draw();
 }
 if(trendHours===24)clock();
 if(ordinal(Date.now()-dayMs)===ordinal(Date.now()))updateToday(Date.now());
 if(hours>24&&(name===selected||(comparing||differenceMode)&&comparisonKeys().includes(name)))draw();
}
// Keep the actual highs and lows in each pixel column without drawing
// tens of thousands of overlapping line segments on the Pi.
function visibleTrace(group,plotWidth,xPos){
 if(group.length<plotWidth*2)return group;
 const trace=[];
 for(let i=0;i<group.length;){
  const x=Math.floor(xPos(group[i][0]));
  let low=i,high=i,j=i+1;
  while(j<group.length&&Math.floor(xPos(group[j][0]))===x){
   if(group[j][1]<group[low][1])low=j;
   if(group[j][1]>group[high][1])high=j;
   j++;
  }
  for(const k of new Set([i,Math.min(low,high),Math.max(low,high),j-1]))trace.push(group[k]);
  i=j;
 }
 return trace;
}
// Convert Denver calendar dates to ordinal days, independent of the browser
// timezone and of 23/25-hour daylight-saving days.
const denverDate=fmt({year:'numeric',month:'numeric',day:'numeric'});
const dayMs=86400000;
function ordinal(t){
 const [m,d,y]=denverDate.format(t).split('/').map(Number);
 return Date.UTC(y,m-1,d)/dayMs;
}
// Approximate solar coordinates (USNO) and the standard -0.833° horizon (NOAA).
// https://aa.usno.navy.mil/faq/sun_approx
// https://gml.noaa.gov/grad/solcalc/solareqns.PDF
const rad=Math.PI/180,sinDeg=x=>Math.sin(x*rad),cosDeg=x=>Math.cos(x*rad);
const j2000=Date.UTC(2000,0,1,12);
function solarPosition(t){
 const d=(t-j2000)/dayMs,g=357.529+.98560028*d,L=280.459+.98564736*d;
 const longitude=L+1.915*sinDeg(g)+.020*sinDeg(2*g),tilt=23.439-.00000036*d;
 const ra=Math.atan2(cosDeg(tilt)*sinDeg(longitude),cosDeg(longitude))/rad;
 const equation=4*((L-ra+180)%360-180);
 return {longitude,g,equation,declination:Math.asin(sinDeg(tilt)*sinDeg(longitude))/rad};
}
function sunTimes(day,{latitude,longitude},round=true){
 const midnight=day*dayMs;
 function event(direction){
  let t=midnight+(720-4*longitude)*60000;
  for(let i=0;i<3;i++){
   const {equation,declination}=solarPosition(t);
   const cosine=(sinDeg(-.833)-sinDeg(latitude)*sinDeg(declination))/(cosDeg(latitude)*cosDeg(declination));
   if(Math.abs(cosine)>1)return cosine<0?'Polar day':'Polar night';
   t=midnight+(720-4*longitude-equation+direction*4*Math.acos(cosine)/rad)*60000;
  }
  return round?Math.round(t/60000)*60000:t;
 }
 return {rise:event(-1),set:event(1)};
}
// Lunar longitude with the largest perturbations, following
// https://www.stjarnhimlen.se/comp/ppcomp.html (sections 8 and 9).
function lunarPhase(t){
 const d=(t-j2000)/dayMs,{longitude,g}=solarPosition(t);
 const L=218.316+13.176396*d,M=134.963+13.064993*d,D=297.850+12.190749*d,F=93.272+13.229350*d;
 const moon=L+6.289*sinDeg(M)+1.274*sinDeg(2*D-M)+.658*sinDeg(2*D)+.214*sinDeg(2*M)
  -.186*sinDeg(g)-.114*sinDeg(2*F)+.059*sinDeg(2*D-2*M)+.057*sinDeg(2*D-M-g);
 const angle=((moon-longitude)%360+360)%360;
 const names=['New moon','Waxing crescent','First quarter','Waxing gibbous','Full moon','Waning gibbous','Last quarter','Waning crescent'];
 const quarter=Math.round(angle/90);
 const index=Math.abs(angle-quarter*90)<6?quarter*2%8:Math.floor(angle/90)*2+1;
 return {angle,name:names[index],percent:Math.round(50*(1-cosDeg(angle)))};
}
function moonShape(angle){
 const c=cosDeg(angle),width=Math.abs(24*c),right=angle<180;
 const sweep=right?1:0,inner=c>0?1-sweep:sweep;
 return '<circle cx="32" cy="32" r="24" fill="#23364e" stroke="#8eabc5" stroke-width=".6"/>'+
  '<path fill="#fff4d9" d="M32 8 A24 24 0 0 '+sweep+' 32 56 A'+width+' 24 0 0 '+inner+' 32 8Z"/>';
}
let skyKey='';
// Use actual adjacent events so a night spans midnight and clock changes.
function skyInterval(now,location){
 const today=ordinal(now);
 const events=[];
 for(const day of [today-1,today,today+1]){
  const {rise,set}=sunTimes(day,location);
  if(Number.isFinite(rise))events.push({at:rise,rise:true});
  if(Number.isFinite(set))events.push({at:set,rise:false});
 }
 events.sort((a,b)=>a.at-b.at);
 const i=events.findIndex(event=>event.at>now);
 if(i<1||events[i-1].rise===events[i].rise)return null;
 const start=events[i-1].at,end=events[i].at;
 return {day:events[i-1].rise,start,end,elapsed:(now-start)/(end-start)};
}
function updateSky(now){
 const key=Math.floor(now/60000)+'/'+settings?.version;
 if(key===skyKey)return;
 skyKey=key;
 const location=settings?.location,phase=lunarPhase(now);
 const interval=location&&skyInterval(now,location);
 const hour=Number(fmt({hour:'numeric',hourCycle:'h23'}).format(now));
 const polar=location&&!interval?sunTimes(ordinal(now),location).rise:null;
 const day=interval?.day??(location?polar==='Polar day':hour>=7&&hour<18);
 document.body.classList.toggle('day',day);
 const first=day?'Sunrise':'Sunset',last=day?'Sunset':'Sunrise';
 $('#skyStartLabel').textContent=first;
 $('#skyEndLabel').textContent=last;
 $('#skyStart').textContent=interval?time.format(interval.start):'—';
 $('#skyEnd').textContent=interval?time.format(interval.end):'—';
 const track=$('#skyTrack');
 track.hidden=!interval;
 let progress='';
 if(interval){
  track.style.setProperty('--elapsed',interval.elapsed*100+'%');
  progress=Math.floor(interval.elapsed*100)+'% of '+(day?'daylight':'the night')+' elapsed';
 }
 const evening=interval?.end??now+((18-hour)*60-new Date(now).getUTCMinutes())*60000;
 const caption=day?'Tonight’s moon: '+lunarPhase(evening).name.toLowerCase():phase.name;
 $('#phaseName').textContent=caption+(location?'':' · Set location');
 $('.simpleSky').title=progress;
 const schedule=interval?first+' '+time.format(interval.start)+' · '+last+' '+time.format(interval.end)+' · '+progress+' · ':'';
 $('.simpleSky').setAttribute('aria-label',schedule+$('#phaseName').textContent);
 const moon=moonShape(phase.angle);
 for(const [i,icon] of document.querySelectorAll('.skyIcon').entries()){
  icon.innerHTML=day?'<defs><linearGradient id="sunlight'+i+'" x2="1" y2="1"><stop stop-color="#fff2c2"/><stop offset=".55" stop-color="#ffba52"/><stop offset="1" stop-color="#fff3b4"/></linearGradient></defs><circle cx="32" cy="32" r="23" fill="url(#sunlight'+i+')"/>':moon;
 }
 $('#moonDisc').innerHTML=moon;
 $('#phaseDetails').textContent=phase.name+' · '+phase.percent+'% illuminated';
 const stamp=t=>dayStamp.format(t)+' '+time.format(t);
 $('#solarDetails').textContent=location?(location.name||'Station')+' · '+(interval?
  first+' '+stamp(interval.start)+' → '+last+' '+stamp(interval.end)+' MT · '+progress:
  typeof polar==='string'?polar:'Sun times unavailable'):
  'Set a station location for sunrise and sunset. The current day schedule is 7 AM to 6 PM Mountain Time.';
 $('#editLocation').disabled=!settings;
}
for(const button of document.querySelectorAll('.sky,.simpleSky,.obsMoon,.obsSolar,.almSky'))button.onclick=()=>showTimedHistory($('#skyInfo'));

function touchKeyboard(keys,dismiss){
 let title,shift,symbols;
 function drawKeys(){
  keys.replaceChildren();
  const rows=symbols?['1234567890','@#$%&*-+=',"()/:;!?_'\""]:['qwertyuiop','asdfghjkl','zxcvbnm'];
  for(const chars of [...rows,null]){
   const row=document.createElement('div');
   const labels=chars?[...(shift?chars.toUpperCase():chars)]:[symbols?'ABC':'123',',','Space','.','⌫'];
   if(!chars&&dismiss)labels.push('Clear','Done');
   if(!symbols&&chars===rows[2])labels.unshift('Shift');
   for(const label of labels){
    const key=document.createElement('button');
    key.type='button';
    key.textContent=label;
    if(label.length>1||label==='⌫')key.className='wide';
    if(label==='Space')key.classList.add('spaceKey');
    if(label==='Shift')key.setAttribute('aria-pressed',String(shift));
    if(label==='⌫')key.setAttribute('aria-label','Backspace');
    row.append(key);
   }
   keys.append(row);
  }
 }
 keys.onpointerdown=e=>e.preventDefault();
 keys.onclick=e=>{
  if(e.target.tagName!=='BUTTON'||!title||title.matches(':disabled'))return;
  const key=e.target.textContent;
  if(key==='Done')return dismiss();
  title.focus({preventScroll:true});
  if(key==='Clear'){title.select();edit('⌫');shift=!symbols;return drawKeys()}
  if(key==='Shift'){shift=!shift;return drawKeys()}
  if(key==='123'||key==='ABC'){symbols=!symbols;shift=false;return drawKeys()}
  edit(key);
 };
 function edit(key){
  let start=title.selectionStart;
  const end=title.selectionEnd;
  if(key==='⌫'&&start===end&&start)start-=[...title.value.slice(0,start)].pop().length;
  const insert=key==='⌫'?'':key==='Space'?' ':key;
  if(title.value.length-end+start+insert.length<=title.maxLength){
   title.setRangeText(insert,start,end,'end');
   title.dispatchEvent(new Event('input'));
  }
  if(shift&&insert.trim()){shift=false;drawKeys()}
 }
 return (field,numeric=false)=>{
  title=field;
  symbols=numeric;
  shift=!numeric&&!field.value;
  drawKeys();
 };
}
// Only the touchscreen talks to its own loopback service. No event data in shared settings.
const hubScreen=location.origin==='http://127.0.0.1:8732';
$('#full').hidden=hubScreen;
let agendaStarted=false;
function setupAgenda(){
 const button=$('#agenda'),dialog=$('#agendaInfo'),list=$('#agendaList');
 let data,previous='',next=0,loading=false;
 const notice=$('#taskNotice'),message=notice.querySelector('span'),undo=notice.querySelector('button');
 let active=null,hideTimer;
 const editor=$('#taskEditor'),form=$('#taskForm'),title=$('#taskTitle'),due=$('#taskDate');
 const choices=$('#taskList'),keys=$('#taskKeys'),status=$('#taskStatus'),choose=$('#chooseDate');
 const addButtons=[$('#taskMenu'),$('#agendaAdd')];
 const eventButtons=[$('#appointmentMenu'),$('#appointmentAdd')];
 const allDay=$('#allDay'),times=$('#appointmentTime');
 let isEvent=false;
 function clockPicker(container){
  const name=container.textContent;
  function dropdown(label,values){
   const select=document.createElement('select');
   select.setAttribute('aria-label',name+' '+label);
   select.replaceChildren(...values.map(v=>new Option(v,v)));
   container.append(select);
   return select;
  }
  const hour=dropdown('hour',Array.from({length:12},(_,i)=>String(i+1)));
  const minute=dropdown('minute',Array.from({length:60},(_,i)=>String(i).padStart(2,'0')));
  const period=dropdown('AM or PM',['AM','PM']);
  return {
   set(h,m){
    hour.value=String(h%12||12);
    minute.value=String(m).padStart(2,'0');
    period.value=h>=12?'PM':'AM';
   },
   get(){return String(Number(hour.value)%12+(period.value==='PM'?12:0)).padStart(2,'0')+':'+minute.value}
  };
 }
 const startClock=clockPicker($('#startClock')),endClock=clockPicker($('#endClock'));
 allDay.onchange=()=>{$('#startClock').hidden=$('#endClock').hidden=allDay.checked};
 times.oninput=()=>{if(status.dataset.timeError==='yes'){status.textContent='';delete status.dataset.timeError}};
 const stationDate=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Denver',year:'numeric',month:'2-digit',day:'2-digit'});
 let saving=false;
 const showTaskKeys=touchKeyboard(keys);
 title.oninput=()=>{$('#taskSave').disabled=!title.value.trim()};
 function selectDay(offset){
  const today=stationDate.format(Date.now());
  due.min=today;
  due.hidden=offset!==null;
  choose.hidden=!due.hidden;
  for(const option of form.querySelectorAll('[data-day]'))option.setAttribute('aria-pressed',String(Number(option.dataset.day)===offset));
  if(offset!==null)due.value=new Date(Date.parse(today)+offset*86400000).toISOString().slice(0,10);
  else{due.focus();due.showPicker?.()}
 }
 for(const option of form.querySelectorAll('[data-day]'))option.onclick=()=>selectDay(Number(option.dataset.day));
 choose.onclick=()=>selectDay(null);
 for(const add of [...addButtons,...eventButtons])add.onclick=()=>{
  const appointmentMode=eventButtons.includes(add);
  const destinations=appointmentMode?data?.calendars:data?.lists;
  if(active||loading||!destinations?.length)return;
  isEvent=appointmentMode;
  if(add.closest('#menuPanel'))dismissMenu();
  dialog.close();
  form.reset();
  $('#taskHeading').textContent=isEvent?'Add Appointment':'Add Task';
  $('#destinationLabel').textContent=isEvent?'Google Calendar':'Google Tasks list';
  $('#dateLabel').textContent=isEvent?'Date':'Due date';
  title.placeholder=isEvent?'Appointment title':'What needs doing?';
  title.setAttribute('aria-label',isEvent?'Appointment title':'Task title');
  times.hidden=!isEvent;
  choices.replaceChildren(...destinations.map(group=>new Option(group.title,group.key)));
  let offset=0;
  if(isEvent){
   const hour=Number(fmt({hour:'2-digit',hourCycle:'h23'}).format(Date.now()))+1;
   offset=hour>=23?1:0;
   startClock.set(offset?9:hour,0);
   endClock.set(offset?10:hour+1,0);
   allDay.onchange();
  }
  selectDay(offset);showTaskKeys(title);title.oninput();
  status.textContent='';
  delete status.dataset.timeError;
  editor.showModal();
  title.focus();
 };
 $('#taskCancel').onclick=()=>editor.close();
 editor.oncancel=e=>{if(saving)e.preventDefault()};
 editor.onclose=()=>{title.value='';choices.replaceChildren();tick()};
 form.onsubmit=async e=>{
  e.preventDefault();
  if(saving||!title.value.trim()||!choices.value)return;
  const payload={title:title.value.trim(),list:choices.value,due:due.value};
  const service=isEvent?'Google Calendar':'Google Tasks';
  if(isEvent){
   Object.assign(payload,{allDay:allDay.checked,start:startClock.get(),end:endClock.get()});
   if(!payload.allDay&&payload.end<=payload.start){
    status.dataset.timeError='yes';
    status.textContent='Choose an end time later on the same day.';return;
   }
  }
  saving=form.querySelector('fieldset').disabled=true;
  status.textContent='Saving to '+service+'…';
  try{
   const response=await fetch('http://127.0.0.1:8733/'+(isEvent?'appointment':'create'),{
    method:'POST',headers:{'Content-Type':'text/plain'},body:JSON.stringify(payload),signal:AbortSignal.timeout(25000)
   });
   if(response.status!==201){
    if(response.status===400){status.textContent=isEvent?'Check the date and Mountain Time, including daylight saving changes.':'Check the title and date.';return}
    if(response.status===409){status.textContent='Options changed. Cancel and reopen the form.';next=0;return}
    throw Error();
   }
   data=await response.json();
   editor.close();
   document.body.append(notice);
   clearTimeout(hideTimer);
   finish('Saved to '+service);
  }catch{
   status.textContent='Save unconfirmed. Check '+service+' before adding it again.';
   next=0;
  }finally{saving=form.querySelector('fieldset').disabled=false}
 };
 button.onclick=()=>{dialog.append(notice);showTimedHistory(dialog)};
 dialog.addEventListener('close',()=>{if(!dialog.open)document.body.append(notice)});
 function controls(){
  for(const add of [...addButtons,...eventButtons]){
   const destinations=eventButtons.includes(add)?data?.calendars:data?.lists;
   add.hidden=!destinations?.length;
   add.disabled=!!active||loading;
  }
  for(const check of list.querySelectorAll('.taskCheck'))check.disabled=!!active||loading;
 }
 function finish(text){
  active=null;
  undo.hidden=true;
  message.textContent=text;
  notice.hidden=!text;
  previous='';
  render(Date.now());
  hideTimer=setTimeout(()=>{notice.hidden=true},5000);
 }
 function begin(task,row,check){
  if(active||loading)return;
  active=task.action;
  controls();
  clearTimeout(hideTimer);
  row.classList.add('completing');
  check.textContent='✓';
  notice.hidden=undo.hidden=false;
  message.textContent=task.title;
  const expires=performance.now()+10000;
  undo.textContent='Undo (10)';
  undo.onclick=()=>{
   clearInterval(timer);
   undo.onclick=null;
   finish('');
  };
  const timer=setInterval(async()=>{
   const remaining=Math.ceil((expires-performance.now())/1000);
   if(remaining>0){undo.textContent='Undo ('+remaining+')';return}
   clearInterval(timer);
   undo.onclick=null;
   undo.hidden=true;
   message.textContent='Saving to Google Tasks…';
   try{
    const response=await fetch('http://127.0.0.1:8733/complete',{
     method:'POST',headers:{'Content-Type':'text/plain'},body:task.action,signal:AbortSignal.timeout(20000)
    });
    if(response.status!==204)throw Error();
    data.tasks=data.tasks.filter(item=>item.action!==task.action);
    finish('Completed in Google Tasks');
   }catch{
    finish('Couldn’t confirm completion. Check Google Tasks.');
    next=0;
    tick();
   }
  },100);
 }
 function render(now){
  const events=data&&now<data.until?data.events.filter(event=>event.end>now):[];
  const tasks=data&&now<data.until?data.tasks||[]:[];
  const overdue=tasks.filter(task=>task.overdue).length;
  const counts=[overdue&&overdue+' overdue',tasks.length>overdue&&(tasks.length-overdue)+' today'].filter(Boolean).join(' · ');
  const visible=!!(events.length||tasks.length);
  const first=events.find(event=>!event.allDay)||events[0];
  const soon=first&&!first.allDay&&first.start>now&&first.start-now<=1800000;
  const label=event=>event.allDay?'All day':event.start<=now?'Now · until '+time.format(event.end):time.format(event.start);
  const key=JSON.stringify([events,events.map(label),soon,tasks]);
  if(previous===key)return;
  previous=key;
  button.hidden=!visible;
  button.parentElement.classList.toggle('scheduled',visible);
  button.classList.toggle('soon',!!soon);
  $('#agendaTime').textContent=first?'Today · '+label(first)+(events.length>1?'  +'+(events.length-1):''):'☐ Tasks · '+counts;
  $('#agendaTitle').textContent=first?.title||tasks[0]?.title||'';
  $('#taskSummary').hidden=!first||!tasks.length;
  $('#taskSummary').textContent='☐ Tasks · '+counts;
  $('#agendaHeading').textContent=tasks.length?(first?'Appointments & tasks':'Pending tasks'):'Today’s appointments';
  list.replaceChildren();
  if(!visible){dialog.close();return}
  function addRow(caption,text){
   const row=document.createElement('p'),when=document.createElement('b'),title=document.createElement('bdi');
   when.textContent=caption;
   title.textContent=text;
   row.append(when,title);
   list.append(row);
   return row;
  }
  for(const event of events)addRow(label(event),event.title);
  for(const task of tasks){
   const caption=task.overdue?'Overdue · '+dayStamp.format(new Date(task.due+'T12:00:00Z')):'Due today';
   const row=addRow(task.action?caption:'☐ '+caption,task.title);
   if(task.action){
    row.className='actionable';
    const check=document.createElement('button');
    check.className='taskCheck';
    check.type='button';
    check.setAttribute('aria-label','Complete '+task.title);
    check.onclick=()=>begin(task,row,check);
    row.prepend(check);
   }
  }
  controls();
 }
 async function tick(){
  if(active||editor.open)return;
  const now=Date.now();
  render(now);
  if(loading||now<next&&(!data||now<data.until))return;
  loading=true;
  controls();
  try{
   const response=await fetch('http://127.0.0.1:8733/today',{cache:'no-store',signal:AbortSignal.timeout(25000)});
   data=response.status===200?await response.json():null;
  }catch{data=null}
  loading=false;
  controls();
  next=Date.now()+(data?300000:60000);
  render(Date.now());
 }
 tick();
 setInterval(tick,15000);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)tick()});
}
$('#editLocation').onclick=()=>{
 $('#skyInfo').close();
 $('#settings').click();
 $('#place').focus();
};
function dailyExtremes(series,end,days){
 const today=ordinal(end),first=today-days+1;
 const result=Array.from({length:days},(_,i)=>({day:first+i}));
 let previous=null,previousDay=null;
 for(const [t,v] of series){
  if(t>end)break;
  const day=ordinal(t),entry=result[day-first];
  if(previous!==null&&t-previous>180000){
   if(result[previousDay-first])result[previousDay-first].gap=true;
   if(entry)entry.gap=true;
  }
  if(entry){
   if(previous===null)entry.gap=true;
   if(!entry.high||v>entry.high.v)entry.high={v,t};
   if(!entry.low||v<entry.low.v)entry.low={v,t};
  }
  previous=t;previousDay=day;
 }
 if(previous!==null&&end-previous>180000&&result[previousDay-first])result[previousDay-first].gap=true;
 return result;
}
let summaryDay=null;
function updateToday(now){
 if(!settings||$('main').hidden||savedGraph)return;
 summaryDay=ordinal(now);
 const {id}=dataSelection(),inside=id==='indoor';
 $('#statsName').textContent=extraChart?.name??(inside?insideName:outsideName);
 statsBody.replaceChildren();
 for(const [key,chart] of Object.entries(charts)){
  const name=primaryKey(inside?1:0,key);
  let rows=(inside?indoorRecent[key]:weather?.[chart.field])||[];
  // On the fall clock change, midnight may be more than 24 hours ago.
  if(extraChart||ordinal(now-dayMs)===summaryDay){
   const path=extraChart?extraChart.id+'/'+key:name;
   loadArchive(path);
   const archive=archives.get(path)?.points||[];
   const before=extraChart?Infinity:rows[0]?.[0]??Infinity;
   rows=archive.filter(([t])=>t>=now-25*3600000&&t<before).concat(extraChart?[]:rows);
  }
  const [day]=dailyExtremes(rows,now,1);
  const row=statsBody.insertRow(),head=document.createElement('th');
  head.textContent=chart.title;
  row.append(head);
  for(const point of [day.low,day.high]){
   const cell=row.insertCell();
   cell.textContent=point?displayValue(key,point.v).toFixed(1)+chart.unit:'—';
   if(point){
    const stamp=document.createElement('time');
    stamp.textContent=time.format(point.t);
    cell.append(stamp);
   }
  }
 }
}
let dailyMode=true,chosenDay=null,shownRange='';
const daily=$('#daily'),detail=$('#dayDetail');
$('#perDay').onclick=()=>{dailyMode=true;draw()};
$('#trend').onclick=()=>{dailyMode=false;draw()};
function renderDays(days,lo,hi,state){
 const {title,digits,unit,axis}=graphTypes[selected];
 daily.setAttribute('aria-label','Daily '+title.toLowerCase()+' highs and lows in '+unit.trim());
 const reading=(p,suffix=unit)=>p.v.toFixed(digits)+suffix;
 const scroll=daily.scrollLeft,focused=daily.contains(document.activeElement);
 const populated=days.filter(d=>d.high);
 const latest=populated.at(-1);
 const range=hours+'-'+days.at(-1).day;
 const reset=shownRange!==range;
 daily.classList.toggle('month',days.length===30);
 shownRange=range;
 if(reset||!populated.some(d=>d.day===chosenDay))chosenDay=latest?.day;
 const label=d=>dayStamp.format((d.day+.5)*dayMs);
 const buttons=[];
 function choose(d){
  chosenDay=d.day;
  for(const b of buttons){
   if(Number(b.dataset.day)===chosenDay)b.setAttribute('aria-current','date');
   else b.removeAttribute('aria-current');
  }
  const flags=[d.gap?'* Partial day':d.day===days.at(-1).day?'Today so far':'',state].filter(Boolean);
  detail.textContent=label(d)+' · High '+reading(d.high)+' at '+time.format(d.high.t)+' · Low '+reading(d.low)+' at '+time.format(d.low.t)+' MT'+(flags.length?' · '+flags.join(' · '):'');
 }
 for(const d of days){
  const b=document.createElement('button');
  b.dataset.day=d.day;
  const dateLabel='<span class="date">'+label(d)+(d.gap&&d.high?'*':'')+'</span>';
  if(!d.high){
   b.disabled=true;b.innerHTML='<span class="missing">—</span>'+dateLabel;
   b.setAttribute('aria-label',label(d)+', no readings');
  }else{
   const top=hi===lo?44:(hi-d.high.v)/(hi-lo)*88;
   const bottom=hi===lo?44:(d.low.v-lo)/(hi-lo)*88;
   b.innerHTML='<span class="high">'+reading(d.high,axis)+'</span><span class="track"><i style="top:'+top+'%;bottom:'+bottom+'%"></i></span><span class="low">'+reading(d.low,axis)+'</span>'+dateLabel;
   b.setAttribute('aria-label',label(d)+' high '+reading(d.high)+' low '+reading(d.low)+(d.gap?', partial readings':''));
   b.onclick=()=>choose(d);
  }
  buttons.push(b);
 }
 daily.replaceChildren(...buttons);
 if(latest)choose(populated.find(d=>d.day===chosenDay));
 else detail.textContent=state||'No readings for these dates';
 if(focused)daily.querySelector('[aria-current]')?.focus({preventScroll:true});
 daily.scrollLeft=reset?daily.scrollWidth:scroll;
}
function historyWindow(name,start,end,note,source=extraChart){
 const {metric,field}=graphTypes[name];
 function windowed(rows){
  const visible=rows.filter(([t])=>t>=start&&t<=end);
  return usesDegrees(metric||name)?displaySeries(visible):visible;
 }
 if(source){
  const key=source.id+'/'+name;
  loadArchive(key);
  const entry=archives.get(key);
  if(entry.state!=='ready')note.textContent=entry.loading?'Loading readings…':'History unavailable · Retrying…';
  return windowed(entry.points||[]);
 }
 const recent=(metric?indoorRecent[metric]:weather?.[field])||[];
 let series=recent;
 if(hours>24){
  loadArchive(name);
  const older=archives.get(name);
  if(older?.points?.length){
   const merged=new Map(older.points);
   for(const [t,v] of recent)merged.set(t,v);
   series=[...merged].sort((a,b)=>a[0]-b[0]);
  }
  if(older?.state==='partial')note.textContent='Partial history · Retrying…';
  else if(older?.state!=='ready')note.textContent='Loading older readings…';
 }
 return windowed(series);
}
// Match each indoor sample with the closest outdoor sample in the sorted feeds.
function differenceHistory(outdoor,indoor){
 const result=[];
 if(!outdoor.length)return result;
 let i=0;
 for(const [t,value] of indoor){
  while(i+1<outdoor.length&&Math.abs(outdoor[i+1][0]-t)<Math.abs(outdoor[i][0]-t))i++;
  const [stamp,outside]=outdoor[i];
  if(Math.abs(stamp-t)>90000)continue;
  const delta=(Math.round(value*10)-Math.round(outside*10))/10;
  result.push([t,delta,outside,value]);
 }
 return result;
}
function draw(){
 if($('main').hidden&&!savedGraph)return;
 clearHover();
 const {insideName,outsideName}=comparing||differenceMode?pairLabels():{insideName:settings?.devices[1].name,outsideName:settings?.devices[0].name};
 const end=Date.now(),start=end-hours*3600000;
 const [kind]=comparisonKeys();
 const {unit,digits,axis,scale,metric}=differenceMode
  ?{unit:kind==='humidity'?' pts':charts[kind].unit,digits:1,axis:usesDegrees(kind)?'°':'',scale:10}
  :graphTypes[comparing?kind:selected];
 const multi=hours>24;
 const showDays=multi&&dailyMode&&!comparing&&!differenceMode;
 $('#dailyTools').hidden=!multi||comparing||differenceMode;
 $('#perDay').setAttribute('aria-pressed',dailyMode);
 $('#trend').setAttribute('aria-pressed',!dailyMode);
 plot.hidden=showDays;daily.hidden=!showDays;detail.hidden=!showDays;
 const note=$('#chartNote');
 note.textContent='';
 const series=(comparing||differenceMode)?[rotating.outside,rotating.inside].map(device=>{
  if(!device)return [];
  if(device.id==='indoor')return historyWindow('indoor-'+kind,start,end,note,null);
  if(device.id==='outdoor')return historyWindow(kind,start,end,note,null);
  return historyWindow(kind,start,end,note,device);
 }):[];
 comparison=comparing?series:[];
 points=differenceMode?differenceHistory(...series):comparing?comparison.flat():historyWindow(selected,start,end,note);
 const unsaved=(comparing||differenceMode?Object.values(rotating):[extraChart||settings?.devices[metric?1:0]])
  .find(d=>d&&(d.id==='indoor'?!indoorSaved:d.id==='outdoor'?weather?.storageOK===false:d.storageOK===false));
 if(unsaved)note.textContent=unsaved.name+' history is in memory only · Check disk storage';
 else if(differenceMode&&!note.textContent){
  note.textContent=points.length?insideName+' − '+outsideName+' · Positive means higher at '+insideName+(kind==='humidity'?' · Percentage points':'')
   :!indoorLoaded||!weather?'Loading paired readings…':'No readings within 90 seconds of each other in this period';
 }
 else if(comparing&&!note.textContent){
  if(!comparison[1].length)note.textContent='No readings for '+insideName+' in this period';
  else if(!comparison[0].length)note.textContent='No readings for '+outsideName+' in this period';
  else if(comparison[1][0][0]>start+180000)note.textContent=insideName+' readings since '+dayStamp.format(comparison[1][0][0])+', '+time.format(comparison[1][0][0])+' MT';
 }
 else if(metric&&!points.length&&!note.textContent)note.textContent=indoorLoaded?'No readings for '+insideName+' in this period':'Waiting for '+insideName+' history…';
 if(showDays){
  note.hidden=true;
  const days=dailyExtremes(points,end,hours/24);
  const valid=days.filter(d=>d.high);
  const lo=Math.min(...valid.map(d=>d.low.v)),hi=Math.max(...valid.map(d=>d.high.v));
  $('#extremes').textContent=valid.length?'Low  '+lo.toFixed(digits)+unit+'    High  '+hi.toFixed(digits)+unit:'';
  renderDays(days,lo,hi,note.textContent);
  return;
 }
 if(!comparing&&(multi||metric)&&!note.textContent&&points.length&&points[0][0]>start+180000){
  note.textContent='Readings since '+dayStamp.format(points[0][0])+', '+time.format(points[0][0])+' MT';
 }
 note.hidden=!note.textContent;
 const w=plotWidth=plot.clientWidth,h=plot.clientHeight;
 if(!w||!h)return;
 svg.replaceChildren();
 $('#empty').hidden=!!points.length;
 if(!points.length){
  $('#extremes').textContent='';
  $('#empty').textContent=note.textContent||(weather?'No readings in this period':'Loading readings…');note.hidden=true;return
 }
 let lo=Infinity,hi=-Infinity;
 for(const [,v] of points){lo=Math.min(lo,v);hi=Math.max(hi,v)}
 if(comparing)$('#extremes').replaceChildren(seriesLabel('outsideLine','● '+outsideName),'   ',seriesLabel('insideLine','● '+insideName));
 else{
  let summary='Low  '+lo.toFixed(digits)+unit+'    High  '+hi.toFixed(digits)+unit;
  if(!savedGraph){
   const mean=points.reduce((sum,p)=>sum+p[1],0)/points.length;
   summary+='    Mean  '+mean.toFixed(1)+unit+'    n = '+points.length.toLocaleString();
  }
  $('#extremes').textContent=summary;
 }
 const size=Math.min(24,Math.max(savedGraph||w<400?11:13,w/82)),left=(differenceMode?5:kind==='pressure'||metric?4.5:3.8)*size,right=w-6,top=size,bottom=h-size*2.1;
 let step=Math.max(1,Math.ceil((hi-lo)*scale/3-1e-8))/scale;
 if(comparing&&step>=5)step=Math.ceil(step/5)*5;
 if(!differenceMode&&kind==='humidity')step=Math.min(step,25);
 let base=Math.round(((lo+hi)/2-2*step)*scale)/scale;
 if(comparing&&step>=5)base=Math.round(base/5)*5;
 if(!differenceMode&&kind==='humidity'){
  base=Math.max(0,Math.min(base,100-4*step));
 }
 xPos=t=>left+(t-start)/(end-start)*(right-left);
 const y=v=>bottom-(bottom-top)*(v-base)/(4*step);
 const parts=['<defs><linearGradient id="fade" x2="0" y2="1"><stop stop-color="#edb75f" stop-opacity=".34"/><stop offset="1" stop-color="#edb75f" stop-opacity=".01"/></linearGradient></defs>'];
 const label=(x,y,text,anchor)=>parts.push('<text x="'+x+'" y="'+y+'" font-family="Segoe UI, sans-serif" font-size="'+size+'" fill="#b3c9bc" text-anchor="'+anchor+'">'+text+'</text>');
 for(let i=0;i<=4;i++){
  let v=Math.round((base+i*step)*scale)/scale;
  label(left-size,y(v)+size*.34,v.toFixed(scale===10?1:0)+axis,'end');
  parts.push('<path d="M'+left+' '+y(v)+'H'+right+'" stroke="#355148" stroke-width="1"/>');
 }
 const ticks=w<400?3:w<680?4:hours===168?7:6;
 for(let i=0;i<=ticks;i++){
  const t=start+(end-start)*i/ticks;
  label(xPos(t),h-size*.32,i===ticks?'Now':multi?dayStamp.format(t):time.format(t),i===0?'start':i===ticks?'end':'middle');
 }
 const trace=(series,color)=>addTrace(parts,series,color,w,xPos,y,{bottom:!comparing&&!differenceMode?bottom:null});
 if(differenceMode&&base<=0&&base+4*step>=0)parts.push('<path stroke="#fff1cd" stroke-dasharray="5 5" d="M'+left+' '+y(0)+'H'+right+'"/>');
 trace(comparing?comparison[0]:points,differenceMode?'#8de2cd':'#f1bc6c');
 if(comparing)trace(comparison[1],'#77d6ff');
 if(!differenceMode&&kind==='temperature'&&base<freezing&&base+4*step>freezing){
  const line=y(freezing);
  parts.push('<path stroke="#9bd5db" stroke-dasharray="5 6" stroke-width="1.5" d="M'+left+' '+line+'H'+right+'"/>');
  label(right,line+(line<2*size?1.25:-.4)*size,freezing+'° freezing','end');
 }
 svg.innerHTML=parts.join('');
}
// Lightly smooth the overview only. Taper the window at gaps and on
// both sides of freezing so crossing times and the latest sample stay exact.
function smoothTemperature(group){
 const side=value=>Math.sign(value-freezing);
 return group.map(([t,value],i)=>{
  let total=value*6,weight=6;
  for(let distance=1;distance<=5;distance++){
   const left=group[i-distance],right=group[i+distance];
   if(!left||!right||side(left[1])!==side(value)||side(right[1])!==side(value))break;
   const pairWeight=6-distance;
   total+=(left[1]+right[1])*pairWeight;
   weight+=2*pairWeight;
  }
  return [t,weight===6?value:total/weight];
 });
}
function addTrace(parts,series,color,w,xPos,y,{bottom=null,overview=false}={}){
 const groups=[];
 for(const p of series){
  if(!groups.length||p[0]-groups.at(-1).at(-1)[0]>180000)groups.push([]);
  groups.at(-1).push(p);
 }
 for(const group of groups){
  const samples=overview?smoothTemperature(group):visibleTrace(group,w,xPos);
  const path='M'+samples.map(([t,v])=>xPos(t).toFixed(2)+' '+y(v).toFixed(2)).join('L');
  if(bottom!==null)parts.push('<path fill="url(#fade)" d="'+path+'V'+bottom+'H'+xPos(group[0][0])+'Z"/>');
  const width=overview?Math.max(2,w/500):Math.max(2,w/680);
  parts.push('<path fill="none" stroke="'+color+'" stroke-width="'+width+'" d="'+path+'"/>');
  const [t,v]=group.at(-1);
  const latest=group===groups.at(-1);
  if(overview&&!latest&&group.length>1)continue;
  const ring=overview?' stroke="#06221b" stroke-width="1.5"':'';
  parts.push('<circle cx="'+xPos(t)+'" cy="'+y(v)+'" r="'+(latest?4:2)+'" fill="'+color+'"'+ring+'/>');
 }
}
function nearest(points,x){
 if(!points.length)return;
 let low=0,high=points.length-1;
 while(low<high){
  const mid=(low+high)>>1;
  if(xPos(points[mid][0])<x)low=mid+1;else high=mid;
 }
 return points[low>0&&Math.abs(xPos(points[low-1][0])-x)<Math.abs(xPos(points[low][0])-x)?low-1:low];
}
function inspect(e){
 if(!points.length)return;
 const x=e.clientX-plot.getBoundingClientRect().left;
 const pair=comparison.map(series=>nearest(series,x));
 const [t,v,outside,inside]=comparing?pair.filter(Boolean).sort((a,b)=>Math.abs(xPos(a[0])-x)-Math.abs(xPos(b[0])-x))[0]:nearest(points,x);
 if(Math.abs(xPos(t)-x)>Math.max(14,plotWidth/30))return clearHover();
 const out=$('output');out.hidden=$('#cursor').hidden=false;
 $('#cursor').style.left=xPos(t)+'px';
 const {unit,digits}=graphTypes[selected];
 const stamp=(hours>24?dayStamp.format(t)+', ':'')+time.format(t);
 if(comparing||differenceMode){
  const {insideName,outsideName}=pairLabels();
  // Subtract the displayed readings so the difference agrees with their precision.
  const [outdoor,indoor]=differenceMode?[outside.toFixed(1),inside.toFixed(1)]:pair.map(p=>p&&Math.abs(p[0]-t)<=90000?p[1].toFixed(1):null);
  const value=n=>n===null?'—':n+unit;
  let difference='—';
  if(outdoor!==null&&indoor!==null){
   const delta=Number(indoor)-Number(outdoor);
   const suffix=unit==='%'?' percentage points':unit;
    const higher=delta>0?insideName+' higher':delta<0?outsideName+' higher':'Equal';
   difference=Math.abs(delta).toFixed(1)+suffix+' · '+higher;
  }
  out.replaceChildren(stamp,document.createElement('br'),seriesLabel('outsideLine',outsideName+' '+value(outdoor)),' · ',seriesLabel('insideLine',insideName+' '+value(indoor)),document.createElement('br'),'Difference '+difference);
 }else out.textContent=stamp+' · '+v.toFixed(digits)+unit;
 out.style.left=Math.max(0,Math.min(plotWidth-out.offsetWidth,xPos(t)-out.offsetWidth/2))+'px';
}
plot.onpointerdown=plot.onpointermove=inspect;
plot.onpointerleave=e=>{if(e.pointerType!=='touch')clearHover()};
function selectRange(n){
 if(n>24&&n!==hours)dailyMode=true;
 hours=n;
 if(!savedGraph)localStorage.range=n;
 document.querySelectorAll('nav button').forEach(b=>b.setAttribute('aria-pressed',Number(b.dataset.hours)===n));
 draw();
}
document.querySelectorAll('nav button').forEach(b=>b.onclick=()=>selectRange(Number(b.dataset.hours)));
$('#full').onclick=()=>{
 dismissMenu();
 if(document.fullscreenElement)document.exitFullscreen();
 else document.documentElement.requestFullscreen();
};
document.addEventListener('fullscreenchange',()=>{
 $('#full').textContent=document.fullscreenElement?'Exit full screen':'Full screen';
});
new ResizeObserver(draw).observe(plot);
// Render the static brass once, independently of sensor updates. Each step
// describes the radius, surface tilt and brightness of a turned section.
function brassRing(){
 const profile=[
  [125,-1.4,.15],[127,-1.3,.42],[129,-.6,.85],[130,.22,1.12],
  [131,.7,.64],[132,-.7,.22],[133,-.55,.94],[134,.4,1.05],
  [135,.7,.5],[136,-.85,.72],[139,-.42,1],[142,0,1.1],
  [145,.45,1],[147,.93,.93],[148,1.3,.55],[149,-.5,.92],[150,1.25,.55]
 ];
 const rim=document.createElement('canvas');
 const size=rim.width=rim.height=900;
 const ctx=rim.getContext('2d'),pixels=ctx.createImageData(size,size);
 // Broad room reflections and narrow highlights from a window on the left.
 const light=(distance,width)=>Math.exp(-((distance/width)**2));
 const reflection=(angle,width)=>light(2*Math.sin(angle/2),width);
 for(let y=0;y<size;y++)for(let x=0;x<size;x++){
  const u=(x+.5)*300/size-150,v=(y+.5)*300/size-150;
  const r=Math.sqrt(u*u+v*v);
  if(r<125||r>150)continue;
  let i=1;
  while(profile[i][0]<r)i++;
  const [a,tilt,gain]=profile[i-1],[b,next,brightness]=profile[i];
  const t=(r-a)/(b-a),angle=Math.atan2(v,u);
  const slope=tilt+(next-tilt)*t+.016*Math.sin(7*r)+.012*Math.sin(15*r);
  const ray=angle+.48*slope;
  const shine=.42+.21*Math.cos(ray+2.2)+.15*Math.cos(5*ray)+.12*Math.sin(9*ray)
   +1.45*reflection(ray+2.25,.32)+.94*reflection(ray+.43,.18)+.84*reflection(ray-1.02,.31)
   +.84*reflection(ray-2.85,.19)+.78*light(slope+.22,.09)+.44*light(slope-.48,.12);
  const grain=.035*Math.sin(14*r)+.08*(Math.random()-.5);
  const exposure=Math.max(0,(shine+grain)*(gain+(brightness-gain)*t));
  const l=exposure<.8?exposure:.8+1.05*(1-Math.exp(.8-exposure));
  const j=(y*size+x)*4;
  pixels.data[j]=255*l;
  pixels.data[j+1]=188*l+30*l*l;
  pixels.data[j+2]=76*l+47*l*l;
  pixels.data[j+3]=255;
 }
 ctx.putImageData(pixels,0,0);
 return rim;
}

// A single shared grain pattern follows the full length of the walnut panel.
function finishInstruments(){
 if($('.dial canvas'))return;
 const rim=brassRing();
 for(const dial of document.querySelectorAll('.simpleGauges .dial')){
  const layer=rim.cloneNode();
  layer.setAttribute('aria-hidden','true');
  layer.width=layer.height=600;
  const brush=layer.getContext('2d');
  brush.imageSmoothingQuality='high';
  brush.drawImage(rim,0,0,600,600);
  dial.prepend(layer);
 }
 const wood=document.createElement('canvas');
 wood.className='walnut';
 wood.setAttribute('aria-hidden','true');
 const w=wood.width=1024,h=wood.height=640;
 const ctx=wood.getContext('2d'),pixels=ctx.createImageData(w,h);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const line=y+5*Math.sin(x*.008+y*.025)+2*Math.sin(x*.016-y*.04)+.4*Math.sin(x*.043+y*.13);
  const value=46+7*Math.sin(line*.09)+5*Math.sin(line*.41)+5*Math.cos(line*1.6)
    +3*Math.sin(line*2.8)+9*(Math.random()-.5);
  const j=(y*w+x)*4;
  pixels.data[j]=value*1.23;
  pixels.data[j+1]=value*.73;
  pixels.data[j+2]=value*.42;
  pixels.data[j+3]=255;
 }
 ctx.putImageData(pixels,0,0);
 $('#simple').prepend(wood);
}
// Each engraved scale and its needle use the same 240-degree sweep.
function instrument(id,key,title,unit,min,max,major,precision){
 const face=$('#'+id);
 const angle=f=>240*f-120;
 function dialTicks(){
  const ticks=[];
  for(let i=0;i<=major*10;i++){
   const rad=angle(i/(major*10)),a=rad*Math.PI/180;
   const big=i%10===0,mid=i%5===0;
   ticks.push(`<path transform="rotate(${rad})" stroke-width="${big?2:mid?1.3:.72}" d="M0 -116V-${big?101:mid?105:109}"/>`);
   if(big)ticks.push(`<text x="${87*Math.sin(a)}" y="${5-87*Math.cos(a)}" font-size="16">${Math.round(min+(max-min)*i/(major*10))}</text>`);
  }
  return ticks.join('');
 }
 face.innerHTML=`<svg viewBox="-150 -150 300 300" role="img">
 <defs>
 <radialGradient id="${id}paper" cx=".56" cy=".6" r=".6">
  <stop stop-color="#fff6db"/><stop offset=".7" stop-color="#efdfb9"/><stop offset="1" stop-color="#c9aa76"/>
 </radialGradient>
 <radialGradient id="${id}recess" cx=".5" cy=".5" fx=".63" fy=".65" r=".5">
  <stop offset=".77" stop-color="#321901" stop-opacity="0"/><stop offset=".94" stop-color="#321901" stop-opacity=".18"/><stop offset="1" stop-color="#170c03" stop-opacity=".85"/>
 </radialGradient>
 <radialGradient id="${id}cap" cx=".3" cy=".22" r=".82">
  <stop stop-color="#fffce5"/><stop offset=".18" stop-color="#ffe7a0"/><stop offset=".44" stop-color="#dc9d44"/>
  <stop offset=".72" stop-color="#79400f"/><stop offset=".9" stop-color="#412206"/><stop offset="1" stop-color="#eebf78"/>
 </radialGradient>
 <linearGradient id="${id}glass" x1=".22" y1="0" x2=".6" y2=".8">
  <stop stop-color="white" stop-opacity=".51"/><stop offset=".48" stop-color="#fff" stop-opacity=".07"/><stop offset="1" stop-color="white" stop-opacity="0"/>
 </linearGradient>
 <filter id="${id}grain"><feTurbulence baseFrequency=".6" numOctaves="3" stitchTiles="stitch"/><feColorMatrix type="saturate" values="0"/><feComposite in2="SourceGraphic" operator="in"/></filter>
 </defs>
 <circle r="126" fill="url(#${id}paper)" stroke="#241507" stroke-width="2"/>
 <circle r="125" fill="white" filter="url(#${id}grain)" opacity=".19"/>
 <circle r="125" fill="url(#${id}recess)"/>
 <circle r="119" stroke="#67401d" stroke-width=".85"/>
 <circle r="117" stroke="#815e36" stroke-width=".45"/>
 <g class="dialTicks" stroke="#332313">${dialTicks()}</g>
 ${[-1,1].map(side=>`<g transform="translate(${side*73} 70) rotate(${side*37})">
  <circle r="5" fill="#5c3b1a" stroke="#fff2c6" stroke-width=".8"/>
  <circle r="4" fill="url(#${id}cap)"/><path d="M-3.3 0h6.6" stroke="#482500" stroke-width="1.3"/>
 </g>`).join('')}
 <path d="M-50 83h18m64 0h18" stroke="#a28250" stroke-width=".7"/>
 <text class="dialTitle" y="28" font-size="15" letter-spacing="1.5" font-weight="bold">${title}</text>
 <text class="dialRoom" y="42" font-size="13"></text>
 <text y="70" font-size="37" font-weight="bold" class="number">—</text>
 <g class="hand">
  <path d="M0 -115L4.5 -6L2 8H-2L-4.5 -6Z" fill="#152a39" stroke="#0b151c" stroke-width="1"/>
  <path d="M0 -110L0 -5H-3.8Z" fill="#688292"/>
 </g>
 <circle r="11.5" fill="url(#${id}cap)" stroke="#492a0b"/>
 <circle r="8.4" fill="url(#${id}cap)" stroke="#ffdd91" stroke-width=".8"/>
 <path d="M-122 3A122 122 0 0 1 100 -70Q-14 -28 -97 62Z" fill="url(#${id}glass)"/>
 <path d="M-112 -43A120 120 0 0 1 -45 -111M101 64A120 120 0 0 1 76 93" fill="none" stroke="#fff" opacity=".36" stroke-width="1.8"/>
 </svg>`;
 const hand=face.querySelector('.hand'),number=face.querySelector('.number');
 return {key,update(value){
  if(key==='temperature'&&unit!==tempUnit){
   unit=tempUnit;
   max=unit==='°C'?50:120;
   major=unit==='°C'?9:8;
   face.querySelector('.dialTicks').innerHTML=dialTicks();
  }
  value=displayValue(key,value);
  const valid=Number.isFinite(value);
  hand.style.opacity=valid?1:0;
  if(valid)hand.style.transform='rotate('+angle(Math.min(1,Math.max(0,(value-min)/(max-min))))+'deg)';
  number.textContent=valid?value.toFixed(precision):'—';
  if(valid){
   const suffix=document.createElementNS(svg.namespaceURI,'tspan');
   suffix.setAttribute('font-size',unit===' hPa'?'17':'25');
   suffix.textContent=unit;number.append(suffix);
  }
  number.setAttribute('font-size',valid&&value.toFixed(1).length>4?'30':'32');
  face.querySelector('svg').setAttribute('aria-label',title+' '+face.querySelector('.dialRoom').textContent+' '+number.textContent);
 }};
}
function setTheme(theme,preview=false){
 if(!preview&&demoHome)endDemo();
 if(theme==='departures'&&activeTheme!==theme){
  for(const group of departures.querySelectorAll('[data-value]')){
   group.replaceChildren();
   delete group.dataset.value;
  }
 }
 activeTheme=theme;
 alpine.classList.toggle('cabin',theme==='seasons');
 alpine.setAttribute('aria-label',theme==='seasons'?'Four Seasons':'Alpine');
 const data=theme==='data',vintage=theme==='vintage';
 if(vintage)finishInstruments();
 document.body.classList.toggle('vintage',vintage);
 document.body.classList.toggle('dataView',data);
 $('main').hidden=!data;
 const layout=themeLayouts[theme];
 for(const section of document.querySelectorAll('#simple,#glass,#alpine,#midnight,#observatory,#fieldStation,#almanac,#astrology,#departures,#gazette'))
  section.hidden=section.id!==layout.section;
 const host=$(layout.menu);
 if(menu.parentElement!==host)host.append(menu);
 document.title=layout.title+' · Weather Station';
 document.querySelectorAll('[data-theme]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.theme===theme));
 if(preview){
  $('#demoTitle').textContent=layout.title;
  scheduleDemo();
 }else if(!dailyThemes.enabled){
  mainTheme=theme;
  localStorage.theme=theme;
 }
 localStorage.removeItem('simpleView');
 clearHover();
 clock();
 if(data){updateToday(Date.now());draw()}
}
const themes=$('#themes');
const themeOrder=Array.from(themes.querySelectorAll('[data-theme]'),b=>b.dataset.theme);
const demoBar=$('#demoBar');
let activeTheme,demoHome,demoTimer,swipe;
// Daily themes use this display's normal theme as the fallback. A slot belongs
// to the date it started, so a manual choice survives midnight within one slot.
const scheduleDialog=$('#themeSchedule'),scheduleEnabled=$('#scheduleEnabled');
const periodNames=['Morning','Daytime','Night'];
const scheduleClock=fmt({hourCycle:'h23',hour:'2-digit',minute:'2-digit'});
const defaultSchedule={enabled:false,slots:[
 {start:360,theme:'gazette'},{start:600,theme:'alpine'},{start:1320,theme:'midnight'}
]};
function validTimes(slots){
 const [a,b,c]=slots.map(s=>s.start);
 return a<b&&(b<c||c<a);
}
function loadSchedule(){
 try{
  const plan=JSON.parse(localStorage.getItem('dailyThemes'));
  if(typeof plan?.enabled==='boolean'&&Array.isArray(plan.slots)&&plan.slots.length===3&&
   plan.slots.every(s=>Number.isInteger(s?.start)&&s.start>=0&&s.start<1440&&
    (s.theme==='main'||themeOrder.includes(s.theme)))&&validTimes(plan.slots))return plan;
 }catch{/* Invalid or unavailable preferences leave the regular theme active. */}
 return defaultSchedule;
}
function currentPeriod(plan,now){
 const [h,m]=scheduleClock.format(now).split(':').map(Number);
 const minute=h*60+m;
 let elapsed=1440,index;
 plan.slots.forEach(({start},i)=>{
  const age=(minute-start+1440)%1440;
  if(age<elapsed){elapsed=age;index=i}
 });
 const slot=plan.slots[index];
 return {key:(ordinal(now)-(minute<slot.start?1:0))*1440+slot.start,
  theme:slot.theme==='main'?mainTheme:slot.theme,index};
}
let dailyThemes=loadSchedule(),lastPeriod,mainTheme;
function followSchedule(){
 if(!dailyThemes.enabled||demoHome||document.hidden||swipe||!panel.hidden||$('dialog[open]'))return;
 const period=currentPeriod(dailyThemes,Date.now());
 if(lastPeriod===period.key)return;
 lastPeriod=period.key;
 if(activeTheme!==period.theme){
  setTheme(period.theme);
  window.scrollTo(0,0);
 }
}
document.addEventListener('visibilitychange',followSchedule);
window.addEventListener('pageshow',followSchedule);
const scheduleControls=periodNames.map(name=>{
 const row=document.createElement('div');
 row.className='scheduleRow';
 row.setAttribute('role','group');
 row.setAttribute('aria-label',name);
 row.innerHTML='<strong></strong><div class="scheduleTime"></div><select class="scheduledTheme"></select><button>Use preview</button>';
 row.querySelector('strong').textContent=name;
 const clock=row.querySelector('div');
 function picker(label,items){
  const el=document.createElement('select');
  el.setAttribute('aria-label',name+' '+label);
  items.forEach((value,j)=>el.add(new Option(value,j)));
  clock.append(el);
  return el;
 }
 const hour=picker('hour',Array.from({length:12},(_,j)=>String(j||12)));
 clock.append(':');
 const minute=picker('minute',Array.from({length:60},(_,j)=>String(j).padStart(2,'0')));
 const half=picker('AM or PM',['AM','PM']);
 const theme=row.querySelector('.scheduledTheme'),use=row.querySelector('button');
 theme.setAttribute('aria-label',name+' theme');
 use.setAttribute('aria-label','Use preview for '+name);
 use.onclick=()=>{
  theme.value=activeTheme;
  scheduleEnabled.checked=true;
  updateScheduleStatus();
 };
 $('#scheduleRows').append(row);
 return {markPreview(){
  use.classList.toggle('assigned',theme.value===activeTheme);
  use.textContent=theme.value===activeTheme?'✓ In use':'Use preview';
 },show(slot){
  hour.value=Math.floor(slot.start/60)%12;
  minute.value=slot.start%60;
  half.value=slot.start>=720?1:0;
  theme.replaceChildren(new Option('Main · '+themeLayouts[mainTheme].title,'main'));
  for(const id of themeOrder)theme.add(new Option(themeLayouts[id].title,id));
  theme.value=slot.theme;
  use.hidden=!demoHome;
 },read(){
  return {start:Number(half.value)*720+Number(hour.value)*60+Number(minute.value),theme:theme.value};
 }};
});
function scheduleDraft(){
 return {enabled:scheduleEnabled.checked,slots:scheduleControls.map(c=>c.read())};
}
function updateScheduleStatus(){
 if(demoHome)for(const control of scheduleControls)control.markPreview();
 const draft=scheduleDraft(),valid=validTimes(draft.slots);
 const current=currentPeriod(draft,Date.now());
 $('#saveSchedule').disabled=!valid;
 $('#scheduleStatus').textContent=!valid?'Choose distinct times in morning, daytime, then night order.':
  draft.enabled?periodNames[current.index]+' now · '+themeLayouts[current.theme].title:'Off · '+themeLayouts[mainTheme].title;
}
function openSchedule(){
 themes.close();
 scheduleEnabled.checked=dailyThemes.enabled;
 scheduleControls.forEach((c,i)=>c.show(dailyThemes.slots[i]));
 $('#previewHint').hidden=!demoHome;
 $('#previewHint').textContent='Previewing '+themeLayouts[activeTheme].title+' · Choose a period and save to end the demo.';
 updateScheduleStatus();
 scheduleDialog.showModal();
}
$('#editSchedule').onclick=$('#demoSchedule').onclick=openSchedule;
scheduleDialog.onchange=updateScheduleStatus;
$('#cancelSchedule').onclick=()=>scheduleDialog.close();
$('#saveSchedule').onclick=()=>{
 const draft=scheduleDraft();
 if(!validTimes(draft.slots))return;
 try{localStorage.setItem('dailyThemes',JSON.stringify(draft))}
 catch{$('#scheduleStatus').textContent='Could not save on this display.';return}
 dailyThemes=draft;
 scheduleDialog.close();
 if(demoHome)endDemo();
 lastPeriod=null;
 if(dailyThemes.enabled)followSchedule();
 else setTheme(mainTheme);
};
function stepTheme(direction){
 const index=themeOrder.indexOf(activeTheme);
 setTheme(themeOrder[(index+direction+themeOrder.length)%themeOrder.length],!!demoHome);
 window.scrollTo(0,0);
}
function scheduleDemo(){
 clearTimeout(demoTimer);
 if(demoHome)demoTimer=setTimeout(advanceDemo,120000);
}
function advanceDemo(){
 if(!demoHome)return;
 if(document.hidden||!panel.hidden||$('dialog[open]')||swipe){
  scheduleDemo();
  return;
 }
 stepTheme(1);
}
function endDemo(){
 clearTimeout(demoTimer);
 demoHome=null;
 demoBar.hidden=true;
 $('#startDemo').textContent='▶ Demo · 2 min';
}
$('#startDemo').onclick=()=>{
 themes.close();
 dismissMenu();
 if(demoHome){setTheme(demoHome);return}
 demoHome=activeTheme;
 $('#keepTheme').textContent=dailyThemes.enabled?'Until next change':'Keep theme';
 demoBar.hidden=false;
 $('#startDemo').textContent='Stop demo';
 stepTheme(1);
};
$('#stopDemo').onclick=()=>setTheme(demoHome);
$('#keepTheme').onclick=()=>setTheme(activeTheme);

// Keep vertical scrolling, pinch zoom and interactive history charts native.
document.addEventListener('pointerdown',e=>{
 if(demoHome)scheduleDemo();
 swipe=null;
 // Some Wayland touchscreen drivers deliver a finger drag as a left mouse drag.
 if(!e.isPrimary||e.button!==0||!panel.hidden||$('dialog[open]'))return;
 if(!e.target.closest('body>section,main')||e.target.closest('#plot,#dashboardMenu,input,select,textarea'))return;
 swipe={id:e.pointerId,x:e.clientX,y:e.clientY,at:e.timeStamp,theme:activeTheme};
},true);
document.addEventListener('selectstart',e=>{if(swipe)e.preventDefault()},true);
document.addEventListener('dragstart',e=>{if(swipe)e.preventDefault()},true);
window.addEventListener('blur',()=>{swipe=null});
document.addEventListener('pointercancel',()=>{swipe=null},true);
document.addEventListener('pointerup',e=>{
 const start=swipe;
 swipe=null;
 if(!start||start.id!==e.pointerId||start.theme!==activeTheme||$('dialog[open]')||!panel.hidden)return;
 const dx=e.clientX-start.x,dy=e.clientY-start.y;
 if(e.timeStamp-start.at>1100||Math.abs(dx)<Math.max(52,Math.min(95,innerWidth*.13))||Math.abs(dx)<Math.abs(dy)*1.8)return;
 // Consume only the synthetic click belonging to this swipe.
 const suppress=click=>{
  if(click.detail){click.preventDefault();click.stopImmediatePropagation()}
 };
 document.addEventListener('click',suppress,{capture:true,once:true});
 const release=()=>document.removeEventListener('click',suppress,true);
 document.addEventListener('pointerdown',release,{capture:true,once:true});
 setTimeout(release,450);
 stepTheme(dx<0?1:-1);
},true);

$('#themesMenu').onclick=()=>{
 dismissMenu();
 $('#editSchedule').classList.toggle('enabled',dailyThemes.enabled);
 themes.showModal();
 const selectedTheme=themes.querySelector('[data-theme][aria-pressed=true]');
 selectedTheme.focus({preventScroll:true});
 selectedTheme.scrollIntoView({block:'nearest'});
};
themes.querySelectorAll('[data-theme]').forEach(b=>b.onclick=()=>{
 themes.close();
 setTheme(b.dataset.theme);
 dismissMenu();
});
for(const [key,,selector] of differences){
 const button=$(selector);
 button.setAttribute('aria-controls','plot');
 button.onclick=()=>{
  extraChart=null;
  selectChart(key,false,true);
 };
}
historyPanel.querySelector('h2').setAttribute('aria-live','polite');
selectChart(Object.hasOwn(graphTypes,localStorage.chart)?localStorage.chart:'temperature',(localStorage.compareReadings??localStorage.compareTemperatures)==='true',localStorage.differenceMode==='true'&&Object.hasOwn(charts,localStorage.chart));
let freezeDays=Number(localStorage.freezeDays);
if(![1,7,30].includes(freezeDays))freezeDays=1;
for(const button of document.querySelectorAll('[data-days]')){
 button.onclick=()=>{
  freezeDays=Number(button.dataset.days);
  localStorage.freezeDays=freezeDays;
  renderFreezes();
  $('.logScroll').scrollTop=0;
 };
}
function recentFreezes(now,days){
 return (weather?.log?.events||[]).filter(e=>e.end>=now-days*dayMs);
}
function freezeStatus(e,now){
 const active=e.reason==='active'&&!failed&&!weather.problem&&now-e.last<180000;
 const gap=e.reason==='gap'||(e.reason==='active'&&!active);
 const duration=Math.floor(e.minutes/60)+'h '+String(e.minutes%60).padStart(2,'0')+'m'+(gap||e.partial?'+':'');
 return {active,gap,duration};
}
function updateFreezeRecord(best,now){
 $('#freezeRecord').hidden=!best;
 if(!best)return;
 const value=$('#recordDuration'),when=$('#freezeWhen');
 const {active,gap,duration}=freezeStatus(best,now);
 const stamp=t=>dayStamp.format(t)+' '+time.format(t);
 const end=ordinal(best.start)===ordinal(best.end)?time.format(best.end):stamp(best.end);
 value.textContent=duration;
 when.textContent=(best.partial?'First seen ':'')+stamp(best.start)+' → '+(active?'Ongoing':(gap?'Last seen ':'')+end);
}
function renderFreezes(){
 const list=$('#events'),empty=$('#none');
 const now=Date.now(),cutoff=now-freezeDays*86400000;
 const rows=recentFreezes(now,freezeDays);
 // Events are newest first, so ties keep the most recent occurrence.
 const best=rows.reduce((winner,e)=>!winner||e.minutes>winner.minutes?e:winner,null);
 updateFreezeRecord(best,now);
 const coverage=weather?.log?.coverage[freezeDays];
 const notices=[];
 document.querySelectorAll('[data-days]').forEach(b=>b.setAttribute('aria-pressed',Number(b.dataset.days)===freezeDays));
 if(coverage?.first){
  notices.push(rows.length+' freeze'+(rows.length===1?'':'s'));
  if(coverage.first>cutoff+180000)notices.push('Readings since '+dayStamp.format(coverage.first)+', '+time.format(coverage.first));
  if(coverage.gaps)notices.push(coverage.gaps+' data gap'+(coverage.gaps===1?'':'s'));
  if(now-coverage.last>180000)notices.push('Last update '+dayStamp.format(coverage.last)+' '+time.format(coverage.last));
 }
 if(failed||weather?.problem)notices.push('Offline');
 else if(freezeDays>1&&weather?.backfill!=='ready')notices.push(weather?.backfill==='partial'?'Partial history · Retrying…':'Loading older readings…');
 $('#coverage').textContent=notices.join(' · ');
 const cell=(tr,value,note)=>{
  const td=tr.insertCell();td.textContent=value;
  if(note){const sub=document.createElement('span');sub.textContent=note;td.append(sub)}
 };
 list.replaceChildren();
 for(const e of rows){
  const tr=list.insertRow(),{active,gap,duration}=freezeStatus(e,now);
  if(active)tr.className='ongoing';
  const startMinute=Math.floor(e.start/60000)*60000;
  cell(tr,time.format(startMinute),(e.partial?'First seen · ':'')+dayStamp.format(startMinute));
  cell(tr,active?'Still freezing':time.format(e.end),active?'As of '+time.format(e.last):gap?'Last seen':dayStamp.format(e.end));
  cell(tr,duration,
    e.minutes===best.minutes?'❄︎ Longest':'');
  cell(tr,temperature(e.low).toFixed(1)+tempUnit);
 }
 empty.hidden=rows.length>0;
 empty.textContent=coverage?.first?'No freezes in the available readings for this period.':
   failed||weather?.problem?'History unavailable. Retrying…':weather?.backfill==='ready'?'No readings available for this period.':'Waiting for temperature history…';
}
for(const id of ['current','longest']){
 const control=$('#'+id).parentElement;
 control.setAttribute('aria-haspopup','dialog');
 control.setAttribute('aria-controls','freezes');
 control.title='Show freeze history';
 control.onclick=()=>{
  renderFreezes();
  showTimedHistory($('#freezes'));
  $('.logScroll').scrollTop=0;
 };
}
async function pollIndoor(){
 let data;
 try{
  const response=await fetch('/api/indoor',{signal:AbortSignal.timeout(6000)});
  if(response.ok){
   const payload=await response.json();
   if(payload.time)data=payload;
   indoorSaved=payload.storageOK;
   indoorRecent.temperature=payload.rows.map(([t,f])=>[t,f]);
   indoorRecent.humidity=payload.rows.map(([t,,rh])=>[t,rh]);
   indoorRecent.dewpoint=payload.dewpointHistory||[];
   indoorRecent.pressure=payload.rows.map(([t,,,hpa])=>[t,hpa]);
   indoorLoaded=true;
   updateToday(Date.now());
  }
 }catch{/* Clear all indoor readings while the station is unreachable. */}
 indoorLiveTime=data?.time||0;
 indoorLive=data;
 clock();
 if(comparing||differenceMode||graphTypes[selected].metric)draw();
 setTimeout(pollIndoor,15000);
}
pollIndoor();
const simpleDate=fmt({weekday:'short',month:'short',day:'numeric'});
const simpleDials={
 '#simpleOutside':instrument('simpleOutdoorDial','temperature','OUTSIDE','°F',-40,120,8,1),
 '#simpleInside':instrument('simpleIndoorDial','temperature','INSIDE','°F',-40,120,8,1)
};
const trendSvg=$('#temperatureTrend svg');
function drawTemperatureTrend(now){
 const w=trendSvg.clientWidth,h=trendSvg.clientHeight;
 if(!w||!h)return;
 const start=now-dayMs;
 $('.trendKey .outsideLine').textContent=sensorRoom(false);
 $('.trendKey .insideLine').textContent=sensorRoom(true);
 $('#temperatureTrend').setAttribute('aria-label','24-hour temperatures · Outside '+sensorRoom(false)+' · Inside '+sensorRoom(true)+' · Freezing '+freezing+tempUnit);
 const series=[sensorSeries(rotating.outside),sensorSeries(rotating.inside)].map(rows=>
  displaySeries((rows||[]).filter(([t,v])=>t>=start&&t<=now&&Number.isFinite(v))));
 const values=series.flat().map(([,v])=>v);
 if(!values.length){
  trendSvg.innerHTML='<text x="50%" y="50%" text-anchor="middle">Waiting for readings…</text>';
  return;
 }
 const size=Math.max(10,Math.min(h/7,w<600?12:w/56,32));
 const left=3*size,right=w-6,top=size,bottom=h-2*size;
 const low=Math.min(freezing,...values),high=Math.max(freezing,...values);
 const intervals=h<115?2:4;
 const rough=(high-low)/intervals;
 const step=[1,2,5,10,15,20,25,30,40,50].find(n=>n>rough)??Math.ceil(rough)+1;
 const rounding=step>=10?5:1;
 const centered=Math.round((low+high-step*intervals)/(2*rounding))*rounding;
 const base=Math.min(Math.floor(low),Math.max(Math.ceil(high)-step*intervals,centered));
 const x=t=>left+(t-start)/dayMs*(right-left);
 const y=v=>bottom-(v-base)/(step*intervals)*(bottom-top);
 const parts=[];
 function label(x,y,text,anchor){
  parts.push('<text x="'+x+'" y="'+y+'" text-anchor="'+anchor+'" font-size="'+size+'">'+text+'</text>');
 }
 for(let i=0;i<=intervals;i++){
  const value=base+i*step,line=y(value);
  if(Math.abs(line-y(freezing))<size*1.15)continue;
  parts.push('<path d="M'+left+' '+line+'H'+right+'" stroke="#ffffff26" stroke-width="1"/>');
  label(left-size*.55,line+size*.32,value+'°','end');
 }
 const frostY=y(freezing),dot=Math.max(2,size*.14);
 parts.push('<path d="M'+left+' '+frostY+'H'+right+'" stroke="#b8efff" stroke-width="'+dot+'" stroke-linecap="round" stroke-dasharray="0 '+dot*3+'"/>');
 label(left-size*.55,frostY+size*.32,freezing+'°','end');
 const ticks=w<360?2:w<600?3:6;
 for(let i=0;i<=ticks;i++){
  const t=start+i*dayMs/ticks;
  label(x(t),h-size*.45,i===ticks?'Now':time.format(t),i===0?'start':i===ticks?'end':'middle');
 }
 addTrace(parts,series[0],'#f1bc6c',w,x,y,{overview:true});
 addTrace(parts,series[1],'#77d6ff',w,x,y,{overview:true});
 trendSvg.innerHTML=parts.join('');
}
new ResizeObserver(()=>drawTemperatureTrend(Date.now())).observe(trendSvg);
function updateSimple(now,live){
 $('#simpleDate').textContent=simpleDate.format(now).replace(',','');
 $('#simpleTime').textContent=time.format(now);
 const outside=key=>{
  const entry=weather?.values?.[key];
  return live&&entry&&now-entry.time<180000&&now-entry.time>=-60000?entry.value:null;
 };
 function station(id,name,f,rh,hpa,dew){
  const indoor=id==='#simpleInside',prefix=indoor?'indoor-':'';
  const location=sensorSubtitle(indoor);
  $(id+' .sensorRoom').textContent=location;
  const label=$(indoor?'#simpleIndoorDial .dialRoom':'#simpleOutdoorDial .dialRoom');
  label.textContent=location;
  label.setAttribute('font-size',13);
  if(location&&document.body.classList.contains('vintage')){
   const width=label.getComputedTextLength();
   if(width>110)label.setAttribute('font-size',13*110/width);
  }
  for(const el of document.querySelectorAll('#simple [data-history="'+prefix+'temperature"]')){
   el.title=name+' temperature history';
   el.setAttribute('aria-label',el.title);
  }
  const valid=Number.isFinite(f);
  const readingText=valid?temperature(f).toFixed(1):'—';
  $(id+' .degrees span').textContent=readingText;
  $(id+' .degrees').classList.toggle('wide',readingText.length>4);
  function reading(metric,text,description){
   const label=name+' '+description+' · Show history';
   for(const el of document.querySelectorAll('#simple [data-history="'+prefix+metric+'"]')){
    el.querySelector('span').textContent=text;
    el.title=label;
    el.setAttribute('aria-label',label);
   }
  }
  const humidity=valid?(Number.isFinite(rh)?Math.round(rh)+'%':'—'):'Offline';
  const pressure=Number.isFinite(hpa)?hpa.toFixed(1):'—';
  reading('humidity',humidity,'relative humidity '+humidity);
  const dewText=Number.isFinite(dew)?temperature(dew).toFixed(1)+tempUnit:'—';
  reading('dewpoint',dewText,'dew point '+dewText);
  reading('pressure',pressure,'barometric pressure '+pressure+' hPa');
  if(document.body.classList.contains('vintage'))simpleDials[id].update(f);
 }
 const out=sensorReading(rotating.outside,now),room=sensorReading(rotating.inside,now);
 station('#simpleOutside',sensorRoom(false),out?.f,out?.rh,out?.hpa,out?.dewpoint);
 station('#simpleInside',sensorRoom(true),room?.f,room?.rh,room?.hpa,room?.dewpoint);
 drawTemperatureTrend(now);
 $('#simpleCurrent').textContent=rotating.outside?.id==='outdoor'?(outside('freeze-time')??'—'):'History';
 $('#freezeButton').title=outsideName+' · Show freeze history';
 $('#freezeButton').setAttribute('aria-label',outsideName+' · Current freeze '+$('#simpleCurrent').textContent+' · Show freeze history');
}
function showTimedHistory(dialog){
 dialog.showModal();
 const activity=new AbortController();
 let timer;
 function resetTimer(){
  clearTimeout(timer);
  timer=setTimeout(()=>dialog===updateDialog&&(installing||checking)?resetTimer():dialog.close(),30000);
 }
 for(const event of ['pointerdown','pointermove','pointerup','click','keydown','wheel','scroll']){
  dialog.addEventListener(event,resetTimer,{capture:true,passive:true,signal:activity.signal});
 }
 dialog.addEventListener('close',()=>{
  clearTimeout(timer);
  activity.abort();
 },{once:true});
 resetTimer();
}

// Move the live chart temporarily, preserving the Data View selection.
function openSimpleHistory(name,device=null,compareDay=false){
 if(savedGraph)return;
 savedGraph={extraChart,selected,comparing,differenceMode,hours,dailyMode,chosenDay,shownRange};
 extraChart=device;
 const metric=graphTypes[name].metric??name;
 $('#dewGuide').hidden=metric!=='dewpoint';
 $('#pressureGuide').hidden=metric!=='pressure';
 $('#humidityGuide').hidden=metric!=='humidity';
 $('#temperatureGuide').hidden=metric!=='temperature';
 historyDialog.append(historyPanel);
 shownRange=null;
 dailyMode=false;
 showTimedHistory(historyDialog);
 if(compareDay)hours=24;
 selectChart(name,compareDay);
 if(compareDay)selectRange(24);
}
historyDialog.onclose=()=>{
 $('#dewGuide').hidden=true;
 $('#pressureGuide').hidden=true;
 $('#humidityGuide').hidden=true;
 $('#temperatureGuide').hidden=true;
 const previous=savedGraph;
 extraChart=settings?.devices.find(d=>d.id===previous.extraChart?.id)??null;
 $('main').append(historyPanel);
 hours=previous.hours;
 dailyMode=previous.dailyMode;
 chosenDay=previous.chosenDay;
 shownRange=previous.shownRange;
 selectChart(previous.selected,previous.comparing,previous.differenceMode);
 selectRange(hours);
 savedGraph=null;
};
function historyTrigger(el,name,customContent=false){
 el.dataset.history=name;
 const metric=graphTypes[name].metric||name;
 if(!customContent&&(metric==='humidity'||metric==='pressure')){
  const icon=$('#readingIcons').content.children[metric==='humidity'?0:1].cloneNode(true);
  icon.classList.add('readingIcon');
  icon.setAttribute('aria-hidden','true');
  el.replaceChildren(document.createElement('span'),icon);
 }
 const label=graphTypes[name].title+' history';
 el.title=label;
 el.setAttribute('aria-label',label);
 el.setAttribute('aria-haspopup','dialog');
 el.setAttribute('aria-controls','simpleHistory');
 if(el.tagName!=='BUTTON'){
  el.setAttribute('role','button');
  el.tabIndex=0;
  el.onkeydown=e=>{
   if(e.key==='Enter'||e.key===' '){e.preventDefault();el.click()}
  };
 }
 el.onclick=()=>{
  const device=rotating[name.startsWith('indoor-')?'inside':'outside'];
  sensorHistory(device,metric);
 };
}
function dialTrigger(id,name,className){
 const button=document.createElement('button');
 button.className=className;
 $(id).append(button);
 historyTrigger(button,name);
}
for(const [station,dial,prefix] of [['#simpleOutside','#simpleOutdoorDial',''],['#simpleInside','#simpleIndoorDial','indoor-']]){
 historyTrigger($(station+' .degrees'),prefix+'temperature');
 historyTrigger($(station+' .rh'),prefix+'humidity');
 historyTrigger($(station+' .stationPressure'),prefix+'pressure');
 historyTrigger($(station+' .dew'),prefix+'dewpoint');
 historyTrigger($(dial+' + .dew'),prefix+'dewpoint');
 dialTrigger(dial,prefix+'temperature','dialTap');
 dialTrigger(dial,prefix+'humidity','gaugeHumidity');
 dialTrigger(dial,prefix+'pressure','gaugePressure');
}
$('#temperatureTrend').onclick=()=>{
 if(rotating.outside&&rotating.inside)openSimpleHistory('temperature',null,true);
 else sensorHistory(rotating.outside||rotating.inside,'temperature');
};
$('#freezeButton').onclick=()=>{
 const previous=freezeDays;
 freezeDays=30;
 $('#current').parentElement.click();
 $('#freezes').addEventListener('close',()=>{
  freezeDays=Number(localStorage.freezeDays)||previous;
 },{once:true});
};
function seriesLabel(className,text){
 const span=document.createElement('span');
 span.className=className;
 span.textContent=text;
 return span;
}
function applyTemperatureUnit(unit){
 const next=unit==='C'?'°C':'°F';
 if(next===tempUnit)return;
 tempUnit=next;
 freezing=unit==='C'?0:32;
 $('#dryExample').textContent=Math.round(temperature(10))+tempUnit;
 $('#warmExample').textContent=Math.round(temperature(86))+tempUnit;
 $('#muggyExample').textContent=Math.round(temperature(65))+tempUnit;
 for(const key of ['temperature','dewpoint']){
  charts[key].unit=graphTypes[key].unit=graphTypes['indoor-'+key].unit=tempUnit;
 }
 for(const el of document.querySelectorAll('.degrees sup'))el.textContent=tempUnit;
 $('.trendKey span').textContent='24h · '+tempUnit;
 $('#freezes th').textContent='Below '+freezing+tempUnit;
 updateToday(Date.now());
}
// Local SVGs keep the display independent of remote icon downloads.
function forecastIcon({summary,day}){
 const sun='<g stroke="#ffc764"><circle cx="16" cy="16" r="6" fill="#efb453"/><path d="M16 3v4m0 18v4M3 16h4m18 0h4M7 7l3 3m12 12 3 3M7 25l3-3m12-12 3-3"/></g>';
 const moon='<path fill="#ffdf94" stroke="#ffe9b7" d="M19 4a12 12 0 1 0 9 19A13 13 0 0 1 19 4Z"/>';
 const cloud='<path stroke="#eff6ff" fill="#97bdd3" d="M8 21a5 5 0 0 1 0-10 8 8 0 0 1 15 2 4 4 0 1 1 1 8Z"/>';
 const precip=/snow|flurr|sleet|ice/i.test(summary)?'<path stroke="#cff5ff" d="M10 23v7m-3-5 6 3m0-3-6 3m15-5v7m-3-5 6 3m0-3-6 3"/>':
  /thunder/i.test(summary)?'<path fill="#ffce62" stroke="#ffce62" d="M16 18h5l-5 6h3l-7 7 2-6h-3Z"/>':
  /rain|shower|drizzle/i.test(summary)?'<path stroke="#7dcfff" stroke-width="2.5" d="M10 24l-2 4m9-4-2 5m9-5-2 4"/>':
  /fog|haze|smoke/i.test(summary)?'<path d="M5 25h18m-13 4h17"/>':'';
 const sky=day?sun:moon;
 const art=precip?cloud+precip:/partly|mostly sunny|mostly clear/i.test(summary)?
  '<g transform="translate(10 -1) scale(.7)">'+sky+'</g><g transform="translate(0 6)">'+cloud+'</g>':
  /cloud|overcast/i.test(summary)?'<g transform="translate(0 3)">'+cloud+'</g>':sky;
 return '<svg viewBox="0 0 32 32" aria-hidden="true">'+art+'</svg>';
}
const forecastStrip=$('#forecast'),forecastDialog=$('#forecastInfo');
let forecastPoint,forecastData,forecastDue=0,forecastRequest;
function forecastDate(day,weekday){
 return new Date(day.date+'T12:00:00Z').toLocaleDateString('en-US',{timeZone:'UTC',weekday,
  ...(weekday==='long'?{month:'short',day:'numeric'}:{})});
}
function forecastTemp(period){
 return Math.round(temperature(period.f));
}
function openForecast(day){
 $('#forecastHeading').textContent=forecastDate(day,'long');
 $('#forecastLocation').textContent=placeLabel(settings.location)||'Station location';
 const list=$('#forecastPeriods');
 list.replaceChildren();
 for(const p of [day.early,...day.periods].filter(Boolean)){
  const section=document.createElement('section');
  const heading=document.createElement('strong'),stats=document.createElement('div'),text=document.createElement('p');
  heading.innerHTML=forecastIcon(p);
  heading.append((p===day.early?'Overnight':p.day?'Day':'Night')+' · '+forecastTemp(p)+tempUnit);
  stats.textContent=[p.wind&&'Wind '+p.wind,p.chance!=null?'Precipitation '+p.chance+'%':''].filter(Boolean).join(' · ');
  text.textContent=p.details;
  section.append(heading,stats,text);
  list.append(section);
 }
 $('#forecastSource').textContent='National Weather Service · '+(forecastData.stale?'Cached · ':'')+
  (forecastData.updated?'Issued '+dayStamp.format(forecastData.updated)+' at '+time.format(forecastData.updated)+' MT':'Issue time unavailable')+
  (tempUnit==='°C'?' · NWS descriptions use °F.':'');
 showTimedHistory(forecastDialog);
 forecastDialog.scrollTop=0;
}
function forecastIssue(){
 const at=forecastData?.updated;
 if(!at)return 'Issue time unavailable';
 return 'Issued '+(ordinal(at)===ordinal(Date.now())?'':dayStamp.format(at)+' ')+time.format(at)+' MT';
}
function renderForecast(){
 renderGazette(Date.now());
 renderDepartures(Date.now());
 forecastStrip.hidden=!forecastPoint;
 forecastStrip.replaceChildren();
 if(!forecastPoint)return;
 if(!forecastData?.days.length){
  forecastStrip.textContent=forecastRequest?'Getting NWS forecast…':'NWS forecast unavailable';
  return;
 }
 for(const [i,day] of forecastData.days.entries()){
  const [first,night]=day.periods;
  const button=document.createElement('button');
  const label=i?forecastDate(day,'short'):first.day?'Today':'Tonight';
  const chance=first.chance==null?'':first.chance+'%';
  button.type='button';
  button.setAttribute('aria-haspopup','dialog');
  button.innerHTML=forecastIcon(first)+'<span></span><small></small><b></b>';
  button.querySelector('span').textContent=label;
  const temps=button.querySelector('b');
  if(first.day)temps.append(forecastTemp(first)+'°');
  const low=first.day?night:first;
  if(low){
   const value=document.createElement('em');
   value.textContent=(first.day?'  ':'')+forecastTemp(low)+'°';
   temps.append(value);
  }
  button.querySelector('small').textContent=chance;
  button.setAttribute('aria-label',[label,first.summary,first.day?'High '+forecastTemp(first)+tempUnit:'',
   low?'Low '+forecastTemp(low)+tempUnit:'',chance&&chance+' precipitation'].filter(Boolean).join(', '));
  button.onclick=()=>openForecast(day);
  forecastStrip.append(button);
 }
 const stamp=document.createElement('div');
 stamp.className='forecastIssue';
 stamp.textContent='NWS forecast · '+(forecastData.stale?'Cached · ':'')+forecastIssue();
 forecastStrip.append(stamp);
}
async function syncForecast(changed,point){
 if(point!==forecastPoint){
  forecastRequest?.abort();
  forecastRequest=forecastData=null;
  forecastPoint=point;
  forecastDue=0;
  forecastDialog.close();
 }
 if(!point||forecastRequest||Date.now()<forecastDue){
  if(changed)renderForecast();
  return;
 }
 const request=forecastRequest=new AbortController();
 if(!forecastData)renderForecast();
 try{
  const response=await fetch('/api/forecast',{signal:AbortSignal.any([request.signal,AbortSignal.timeout(20000)])});
  if(!response.ok)throw Error();
  const data=await response.json();
  if(data.point!==point)return;
  forecastData=data;
  if(!alpine.hidden)renderAlpine(Date.now());
 }catch{
  if(!request.signal.aborted)forecastData=null;
 }finally{
  if(request===forecastRequest){
   forecastRequest=null;
   forecastDue=(Math.floor(Date.now()/300000)+1)*300000;
   renderForecast();
  }
 }
}
const alertBanner=$('#alertBanner'),alertInfo=$('#alertInfo'),alertStatus=$('#alertStatus');
let alertPoint,alertRequest,alertData,alertSignature;
const alertTime=stamp=>dayStamp.format(stamp)+' at '+time.format(stamp)+' MT';
function renderAlerts(){
 const now=Date.now();
 const checked=alertData?.checked;
 const current=checked&&now-checked<150000;
 const alerts=current?alertData.alerts.filter(a=>a.expires>now):[];
 const status=!alertPoint?'Set a station location':!current?
  (alertRequest&&!alertData?'Checking…':'Unavailable'):alerts.length?alerts.length+' active':'None active';
 alertStatus.textContent=status;
 $('#alertSource').textContent='National Weather Service · '+(settings?.location?.name||'Station')+
  (current?' · Checked '+time.format(checked)+' MT':'');
 const signature=JSON.stringify([status,alerts]);
 if(signature===alertSignature)return;
 alertSignature=signature;
 const list=$('#alertList');
 list.replaceChildren();
 alertBanner.hidden=!alerts.length;
 if(!alerts.length){
  list.textContent=current?'No active alerts for this location.':alertPoint?
   'Unable to confirm current alerts. Check weather.gov for local warnings.':'Choose a location in Settings to check for alerts.';
  return;
 }
 const first=alerts[0];
 alertBanner.classList.toggle('warning',['Extreme','Severe'].includes(first.severity)||/warning/i.test(first.event));
 alertBanner.querySelector('strong').textContent=first.event;
 $('#alertUntil').textContent='Until '+alertTime(first.expires);
 $('#alertMore').textContent=alerts.length>1?'+'+(alerts.length-1)+' more':'';
 for(const a of alerts){
  const details=document.createElement('details');
  details.open=a===first;
  function add(tag,text){
   if(!text)return;
   const el=document.createElement(tag);
   el.textContent=text;
   details.append(el);
  }
  add('summary',a.event);
  add('strong',a.severity+' · Until '+alertTime(a.expires));
  if(a.onset&&a.onset>now)add('p','Expected onset '+alertTime(a.onset));
  add('p',a.headline);
  add('p',a.area);
  if(a.instruction){add('strong','Instructions');add('p',a.instruction)}
  add('p',a.description);
  add('p',a.office);
  list.append(details);
 }
}
function openAlerts(){
 renderAlerts();
 alertInfo.showModal();
}
alertBanner.onclick=openAlerts;
$('#alertMenu').onclick=()=>{dismissMenu();openAlerts()};
async function syncAlerts(point){
 if(point!==alertPoint){
  alertRequest?.abort();
  alertRequest=alertData=null;
  alertPoint=point;
  alertInfo.close();
 }
 if(!point||alertRequest){renderAlerts();return}
 const request=alertRequest=new AbortController();
 if(!alertData)renderAlerts();
 try{
  const response=await fetch('/api/alerts',{signal:AbortSignal.any([request.signal,AbortSignal.timeout(12000)])});
  if(!response.ok)throw Error();
  const data=await response.json();
  if(request===alertRequest)alertData=data.point===point?data:null;
 }catch{
  if(!request.signal.aborted)alertData=null;
 }finally{
  if(request===alertRequest){
   alertRequest=null;
   renderAlerts();
  }
 }
}
function applyDevices(next){
 if(settings&&next.version<settings.version)return;
 const changed=next.version!==settings?.version;
 settings=next;
 applyTemperatureUnit(next.temperatureUnit);
 const place=settings.location;
 const point=place?[place.latitude,place.longitude].map(n=>n.toFixed(2)).join(','):'';
 void syncForecast(changed,point);
 void syncAlerts(point);
 const [outside,inside,...extras]=settings.devices;
 $('#settings').disabled=false;
 $('#sensors').hidden=false;
 if($('#sensorList').open)showSensors();
 if(!dataTable.rows.length&&!savedGraph&&localStorage.chartDevice)extraChart=extras.find(d=>d.id===localStorage.chartDevice);
 if(extraChart){
  const updated=extras.find(d=>d.id===extraChart.id);
  if(updated)extraChart=updated;
  else if(savedGraph)historyDialog.close();
  else extraChart=null;
 }
 if(!changed)return;
 outsideName=outside.name;
 insideName=inside.name;
 rotateSensors(Date.now());
 $('#freezeTitle').textContent='Freeze history · '+outsideName;
 buildRows();
 $('#trendPicker p').textContent='Choose how far back to check each sensor’s readings.';
 for(const [key,chart] of Object.entries(charts)){
  const label=chart.title.toLowerCase();
  graphTypes[key]={...chart,title:outsideName==='Outdoor'?chart.title:outsideName+' '+label};
  graphTypes['indoor-'+key].title=insideName+' '+label;
 }
 selectChart(selected,comparing,differenceMode);
}
const deviceDialog=$('#deviceSettings'),deviceFields=$('#deviceFields');
let editingVersion;
function deviceRow({id='',name='',address='',displayGroup='inside'}){
 const row=document.createElement('section');
 row.dataset.id=id;
 function field(labelText,key,value){
  const label=document.createElement('label'),input=document.createElement('input');
  label.textContent=labelText;
  input.name=key;
  if(hubScreen)input.inputMode='none';
  input.required=true;
  input.maxLength=key==='address'?15:20;
  input.value=value;
  label.append(input);
  return label;
 }
 const label=document.createElement('label'),group=document.createElement('select');
 label.className='unitChoice';
 group.name='displayGroup';
 group.add(new Option('Inside','inside'));
 group.add(new Option('Outside','outside'));
 group.value=displayGroup;
 label.append('Sensor location',group);
 row.append(field('Sensor name','name',name),label);
 if(id!=='outdoor'&&id!=='indoor'){
  const details=document.createElement('details'),summary=document.createElement('summary');
  summary.textContent='Connection details';
  details.open=!id;
  details.append(summary,field('Local IP address','address',address));
  const remove=document.createElement('button'),notice=document.createElement('span');
  remove.type='button';
  remove.className='removeSensor';
  remove.textContent='Remove sensor';
  notice.setAttribute('role','status');
  notice.className='removalNote';
  remove.onclick=()=>{
   if(!id){row.remove();$('#addSensor').focus();return}
   const pending=row.classList.toggle('pendingRemoval');
   for(const input of row.querySelectorAll('input,select'))input.disabled=pending;
   notice.textContent=pending?'Save changes to remove '+name+'. Past readings stay on the hub. Adding it again starts a new history.':'';
   remove.textContent=pending?'Undo removal':'Remove sensor';
   remove.scrollIntoView({block:'nearest'});
  };
  row.append(details,notice,remove);
 }
 deviceFields.append(row);
 return row;
}
const placeInput=$('#place'),placeResults=$('#placeResults');
function placeLabel(place){
 return place.zip?place.name+' · '+place.zip:place.name;
}
let placeName='',searchId=0;
function selectPlace(place){
 searchId++;
 placeInput.value='';
 placeResults.replaceChildren();
 placeName=place?.name||'';
 $('#latitude').value=place?.latitude??'';
 $('#longitude').value=place?.longitude??'';
 $('#locationName').textContent=place?placeLabel(place)||'Custom coordinates':'No location · Daylight from 7 AM to 6 PM';
 $('#clearPlace').hidden=!place;
}
function locationQuery(text){
 const cleaned=text.trim().replace(/,?\s+(USA|United States)$/i,'').trim();
 const zip=cleaned.match(/\b(\d{5})(?:-\d{4})?$/);
 if(zip)return zip[1];
 const parts=cleaned.split(',').map(s=>s.trim());
 const area=parts.at(-1).match(/^(.+)\s+([a-z]{2})$/i);
 const [city,state]=area?area.slice(1):parts.slice(-2);
 if(!city||!state||!/^[\p{L} .’'-]+$/u.test(city)||!/^[a-z .'-]+$/i.test(state))return '';
 return city.trim()+', '+state;
}
placeInput.oninput=()=>{searchId++;placeResults.replaceChildren()};
placeInput.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();$('#findPlace').click()}};
$('#findPlace').onclick=async()=>{
 const query=locationQuery(placeInput.value),id=++searchId;
 if(!query){placeResults.textContent='Enter a ZIP, City, ST or an address ending in a ZIP.';return}
 placeInput.value=query;
 placeResults.textContent='Looking up location…';
 try{
  const response=await fetch('/api/locations?choices=1&q='+encodeURIComponent(query),{signal:AbortSignal.timeout(9000)});
  if(!response.ok)throw Error();
  const matches=await response.json();
  if(id!==searchId)return;
  placeResults.textContent=matches.length?'Select your town, then save changes.':'No match. Try a ZIP or enter coordinates.';
  for(const place of matches){
   const option=document.createElement('button');
   option.type='button';
   option.textContent=placeLabel(place);
   const note=document.createElement('small');
   note.textContent=place.miles!=null?'Other ZIP in town · '+place.miles.toFixed(1)+' mi from '+query:
    !place.zip?'Town center':place.zip===query?'ZIP match':'ZIP location';
   option.append(note);
   option.onclick=()=>selectPlace(place);
   placeResults.append(option);
  }
 }catch{if(id===searchId)placeResults.textContent='Search unavailable. Try again or enter coordinates.'}
};
$('#clearPlace').onclick=()=>selectPlace(null);
for(const input of [$('#latitude'),$('#longitude')])input.oninput=()=>{
 placeName='';$('#locationName').textContent='Custom coordinates';$('#clearPlace').hidden=false;
};
const lowMode=$('#lowMode'),lowLimit=$('#lowLimit');
let originalDevices,editingLowF;
function showLowEditor(){
 const celsius=$('#temperatureUnit').value==='C';
 $('#lowUnit').textContent=celsius?'(°C)':'(°F)';
 lowLimit.min=-40;
 lowLimit.max=celsius?50:122;
 lowLimit.value=editingLowF===null?'':(celsius?(editingLowF-32)*5/9:editingLowF).toFixed(1);
 $('#lowField').hidden=lowLimit.disabled=lowMode.value==='off';
}
// Preserve the exact saved threshold across unit toggles and unrelated edits.
lowLimit.oninput=()=>{
 const n=lowLimit.valueAsNumber;
 editingLowF=Number.isFinite(n)?($('#temperatureUnit').value==='C'?Number((n*1.8+32).toFixed(2)):n):null;
};
lowMode.onchange=showLowEditor;
$('#temperatureUnit').onchange=showLowEditor;
const backupMode=$('#backupMode');
let originalBackup;
function backupHelp(){
 const text={
  disabled:'Stops new backups and pauses delivery. Saved backups and queued files are kept.',
  usb:'Create a WeatherStationBackups folder at the top of one mounted USB drive. The first check pairs that drive. Backups queue while it is away.',
  network:'Uses the server configured on this station. Backups queue while the server is offline.'
 };
 $('#backupHelp').textContent=backupMode.disabled?'The backup service needs setup or a recent check on this station.':
  text[backupMode.value]+' Changes take effect at the next check, within 15 minutes.'+
  (!settings.networkConfigured?' Network server requires setup on the station.':'');
}
backupMode.onchange=backupHelp;
function devicePayload(){
 const lat=$('#latitude').value,lon=$('#longitude').value;
 const location=lat?{latitude:Number(lat),longitude:Number(lon),name:placeName}:null;
 const devices=Array.from(deviceFields.querySelectorAll(':scope > section:not(.pendingRemoval)'),row=>({
  id:row.dataset.id,name:row.querySelector('[name=name]').value.trim(),
  displayGroup:row.querySelector('[name=displayGroup]').value,
  address:row.querySelector('[name=address]')?.value.trim()
 }));
 const indoorLowF=lowMode.value==='on'?editingLowF:null;
 return JSON.stringify({version:editingVersion,devices,location,
  backupMode:backupMode.value===originalBackup?undefined:backupMode.value,temperatureUnit:$('#temperatureUnit').value,indoorLowF});
}
const settingsScroll=$('#settingsScroll');
const systemAvailable=()=>hubScreen&&(weather?.edition==='standard'||weather?.specialControls===true);
$('#networkSetup').onclick=()=>{if(systemAvailable())location.assign('http://127.0.0.1:8734/network')};
$('#factoryReset').onclick=()=>{if(systemAvailable())location.assign('http://127.0.0.1:8734/reset')};
const powerDialog=$('#powerDialog'),powerConfirm=$('#powerConfirm'),powerCancel=$('#powerCancel');
let powerRequest=null,powerBusy=false,powerTimeout;
async function powerCall(stage,body){
 const response=await fetch('http://127.0.0.1:8734/power/'+stage,{
  method:'POST',headers:{'Content-Type':'application/json','X-Station-Power':'1'},
  body:JSON.stringify(body),signal:AbortSignal.timeout(8000),credentials:'omit',redirect:'error'
 });
 if(!response.ok)throw Error();
 return response.json();
}
function powerMessage(text){
 $('#powerStatus').textContent=text;
 powerConfirm.disabled=true;
 powerCancel.textContent='Close';
 powerCancel.disabled=false;
 powerBusy=false;
}
for(const button of document.querySelectorAll('[data-power]')){
 button.onclick=async()=>{
  if(!systemAvailable()||powerDialog.open)return;
  const action=button.dataset.power,restart=action==='restart';
  const request=powerRequest={action};
  $('#powerTitle').textContent=restart?'Restart this hub?':'Shut down this hub?';
  $('#powerText').textContent=(restart?'The dashboard will reopen automatically.':'The hub will stay off until you press its power button.')+' Unsaved changes will be lost.';
  $('#powerStatus').textContent='Checking availability…';
  powerCancel.textContent='Cancel';
  powerCancel.disabled=false;
  powerConfirm.textContent=restart?'Confirm restart':'Confirm shut down';
  powerConfirm.disabled=true;
  powerDialog.showModal();
  try{
   const result=await powerCall('prepare',{action});
   if(request!==powerRequest||!powerDialog.open)return;
   if(!result.token)throw Error();
   request.token=result.token;
   $('#powerStatus').textContent='';
   powerConfirm.disabled=false;
   powerTimeout=setTimeout(()=>powerMessage('Confirmation expired. Close and try again.'),29000);
  }catch{
   if(request===powerRequest)powerMessage('Power controls are unavailable. Close and try again.');
  }
 };
}
powerCancel.onclick=()=>powerDialog.close();
powerDialog.oncancel=event=>{if(powerBusy)event.preventDefault()};
powerDialog.onclose=()=>{clearTimeout(powerTimeout);powerRequest=null};
powerConfirm.onclick=async()=>{
 if(!powerRequest?.token||powerBusy||powerConfirm.disabled||!powerDialog.open)return;
 clearTimeout(powerTimeout);
 powerBusy=powerConfirm.disabled=powerCancel.disabled=true;
 const restart=powerRequest.action==='restart';
 $('#powerStatus').textContent=restart?'Restarting…':'Shutting down…';
 try{
  const result=await powerCall('confirm',powerRequest);
  if(!result.accepted){powerMessage('The hub declined this request. Close and try again.');return}
  powerMessage(restart?'Restart requested. Please wait.':'Shutdown requested. Please wait until the hub powers off.');
 }catch{powerMessage('Could not confirm the request. Wait to see if the hub powers off before trying again.')}
};
if(hubScreen){
 const keys=$('#settingsKeys');
 placeInput.inputMode='none';
 let editing=null;
 function dismiss(){
  keys.hidden=true;
  editing?.blur();
  editing=null;
 }
 const showKeys=touchKeyboard(keys,dismiss);
 settingsScroll.addEventListener('focusin',event=>{
  const field=event.target;
  if(!field.matches('#deviceFields input, #place'))return;
  editing=field;
  showKeys(field,field.name==='address');
  keys.hidden=false;
  requestAnimationFrame(()=>{
   if(editing===field)field.scrollIntoView({block:'center'});
  });
 });
 deviceDialog.addEventListener('click',event=>{
  if(editing&&!keys.contains(event.target)&&document.activeElement!==editing)dismiss();
 });
 deviceDialog.addEventListener('close',dismiss);
}
// Some touch displays send mouse events. Leave native touch scrolling to the browser.
function enablePageDrag(scroller){
 let drag=null;
 scroller.addEventListener('pointerdown',event=>{
  if(event.pointerType==='touch'||event.button!==0||!event.isPrimary)return;
  if(event.target.closest('input,select,a')||
     event.clientX>=scroller.getBoundingClientRect().left+scroller.clientWidth)return;
  drag={id:event.pointerId,y:event.clientY,top:scroller.scrollTop};
  event.target.setPointerCapture(event.pointerId);
 });
 scroller.addEventListener('pointermove',event=>{
  if(drag?.id!==event.pointerId)return;
  const distance=drag.y-event.clientY;
  if(!scroller.classList.contains('dragging')){
   if(Math.abs(distance)<6)return;
   // Route the release to the scroller so dragging over a button won't activate it.
   scroller.setPointerCapture(event.pointerId);
   scroller.classList.add('dragging');
  }
  scroller.scrollTop=drag.top+distance;
 });
 function endDrag(){
  drag=null;
  scroller.classList.remove('dragging');
 }
 for(const type of ['pointerup','pointercancel','lostpointercapture']){
  scroller.addEventListener(type,event=>{
   if(drag?.id!==event.pointerId)return;
   if(type==='lostpointercapture'&&scroller.hasPointerCapture(event.pointerId))return;
   endDrag();
  });
 }
 scroller.closest('dialog').addEventListener('close',endDrag);
}
enablePageDrag(settingsScroll);
for(const page of document.querySelectorAll('.pageBody')){
 enablePageDrag(page);
 page.closest('dialog').addEventListener('close',()=>{page.scrollTop=0});
}
for(const button of document.querySelectorAll('.settingsLinks button')){
 button.onclick=()=>{
  const heading=document.getElementById(button.dataset.jump);
  heading.focus({preventScroll:true});
  heading.scrollIntoView({block:'start'});
 };
}
$('#settings').onclick=()=>{
 dismissMenu();
 $('#systemJump').hidden=$('#systemSettings').hidden=!systemAvailable();
 selectPlace(settings.location);
 $('#manualPlace').open=false;
 editingVersion=settings.version;
 originalBackup=settings.backupMode??'disabled';
 backupMode.value=originalBackup;
 backupMode.disabled=!settings.backupManaged||!!weather.backup?.stale;
 const networkOption=backupMode.querySelector('[value=network]');
 networkOption.hidden=!weather.features?.networkBackup;
 networkOption.disabled=networkOption.hidden||!settings.networkConfigured;
 $('#backupSettings').hidden=weather.edition==='standard'&&!settings.backupManaged;
 backupHelp();
 $('#temperatureUnit').value=settings.temperatureUnit??'F';
 editingLowF=settings.indoorLowF??null;
 lowMode.value=editingLowF===null?'off':'on';
 showLowEditor();
 deviceFields.replaceChildren();
 settings.devices.forEach(deviceRow);
 originalDevices=devicePayload();
 $('#deviceError').textContent=settings.configError?'Check the device configuration on the hub before editing.':'';
 $('#saveDevices').disabled=settings.configError;
 deviceDialog.showModal();
 settingsScroll.scrollTop=0;
};
$('#cancelDevices').onclick=()=>deviceDialog.close();
$('#addSensor').onclick=()=>deviceRow({}).querySelector('input').focus();
$('#deviceForm').onsubmit=async event=>{
 event.preventDefault();
 if(placeInput.value.trim()){
  $('#deviceError').textContent='Find and select the town or clear the search field before saving.';
  placeInput.focus();return;
 }
 const lat=$('#latitude').value,lon=$('#longitude').value;
 if(!!lat!==!!lon){$('#deviceError').textContent='Enter both coordinates or clear the location.';return}
 const body=devicePayload();
 if(body===originalDevices){deviceDialog.close();return}
 $('#saveDevices').disabled=true;
 $('#deviceError').textContent='';
 try{
  const response=await fetch('/api/devices',{method:'POST',headers:{'Content-Type':'application/json','X-Station-Settings':'1'},
   body,signal:AbortSignal.timeout(8000)});
  if(!response.ok){
   $('#deviceError').textContent=(await response.text())||'Could not save settings. Check your dashboard connection.';
   if(response.status===409)applyDevices((await (await fetch('/api/weather')).json()).settings);
   return;
  }
  applyDevices(await response.json());
  showBackups(weather.backup);
  clock();
  deviceDialog.close();
 }catch{$('#deviceError').textContent='Could not confirm changes. Check the hub connection and try again.'}
 finally{$('#saveDevices').disabled=false}
};
function showSensors(){
 const list=$('#sensorReadings');
 list.replaceChildren();
 for(const device of settings.devices){
  const row=document.createElement('section'),buttons=document.createElement('div');
  const live=sensorReading(device,Date.now());
  const saved=device.id==='outdoor'?weather.storageOK:device.id==='indoor'?indoorSaved:device.storageOK;
  row.textContent=device.name+' · '+(device.displayGroup==='inside'?'Inside':'Outside')+(live?'':' · Offline')+(saved===false?' · Check storage':'');
  for(const [key,field] of differences){
   const button=document.createElement('button'),value=document.createElement('strong');
   button.textContent=charts[key].title;
   value.textContent=Number.isFinite(live?.[field])?displayValue(key,live[field]).toFixed(1)+charts[key].unit:'—';
   button.append(value);
   button.onclick=()=>sensorHistory(device,key);
   buttons.append(button);
  }
  row.append(buttons);
  list.append(row);
 }
}
$('#sensors').onclick=()=>{
 dismissMenu();
 showSensors();
 $('#sensorList').showModal();
};
selectRange(hours);
// Generate the offline artwork once per browser session. Use the same image for the tile and display.
function landscape(desert){
 const canvas=document.createElement('canvas');
 canvas.width=1920;canvas.height=1080;
 const c=canvas.getContext('2d');
 let seed=87;
 const random=()=> (seed=seed*16807%2147483647)/2147483647;
 function wash(y,h,...colors){
  const g=c.createLinearGradient(0,y,0,y+h);
  colors.forEach((color,i)=>g.addColorStop(i/(colors.length-1),color));
  c.fillStyle=g;c.fillRect(0,y,1920,h);
 }
 function shape(points,color){
  c.fillStyle=color;c.beginPath();
  for(const [x,y] of points)c.lineTo(x,y);
  c.closePath();c.fill();
 }
 wash(0,680,...(desert?['#342545','#ae5557','#ffb561']:['#153f57','#5ea4ab','#ffdd9f']));
 // Wisps of cloud in the evening light.
 for(let i=0;i<90;i++){
  const x=random()*1920,y=220+random()*330,w=random()*340;
  shape([[x-w,y],[x,y-2-random()*9],[x+w,y],[x,y+3]],'#ffefbb16');
 }
 function ridge(base,amplitude,phase,color,trees=0){
  const points=[[0,1080]];
  for(let x=0;x<=1920;x+=4){
   const t=x/180+phase;
   const y=base+amplitude*(Math.sin(t)+.33*Math.cos(2.3*t)+.09*Math.sin(10*t))+random()*5;
   points.push([x,y]);
   if(trees){
    const h=trees*(.15+random());
    for(let j=0;j<4;j++){
     const b=y-h*(.55-j*.2),w=h*(.07+j*.033);
     shape([[x-w,b],[x,b-h*.45],[x+w,b]],color);
    }
   }
  }
  shape([...points,[1920,1080]],color);
 }
 if(desert){
  ridge(575,40,1,'#d57150');
  function mesa(x,y,w,h,face,shade){
   const outline=[[0,1],[.2,.74],[.27,.68],[.31,.3],[.36,.29],[.38,.06],[.42,.06],[.43,0],[.72,0],[.74,.12],[.78,.14],[.81,.69],[1,1],[1.4,1.5],[-.6,1.5]];
   const map=([u,v])=>[x+w*u,y+h*v];
   shape(outline.map(map),face);
   shape([...outline.slice(0,9),[.59,.05],[.57,.58],[.51,.62],[.42,.85],[.12,1.5],[-.6,1.5]].map(map),shade);
   for(let i=0;i<24;i++){
    const u=.43+random()*.28;
    shape([[u,.02],[u+.012,.02],[u-.02,random()*.77]].map(map),'#50192835');
   }
  }
  mesa(355,391,492,252,'#d95d32','#863349');
  mesa(860,305,356,355,'#e37437','#6b2b41');
  mesa(1130,398,163,260,'#b3412c','#69263c');
  ridge(670,38,3,'#773248');
  ridge(748,58,6,'#48253b');
  ridge(887,111,2,'#231b2c');
 }else{
  ridge(462,82,2,'#54858c');
  ridge(544,61,5,'#316774',24);
  ridge(632,49,1,'#173f49',58);
  wash(687,393,'#e9c997','#548189','#123444');
  for(let i=0;i<2500;i++){
   c.fillStyle=i%2?'#ffe3a838':'#0c33432e';
   c.fillRect(random()*1920,687+random()*393,random()*98,random()*3);
  }
  ridge(898,131,2,'#092c32',104);
  for(const [x,y] of [[861,384],[897,367],[922,391],[962,373]]){
   c.strokeStyle='#183e48';c.lineWidth=3;c.beginPath();c.moveTo(x-17,y-6);
   c.quadraticCurveTo(x-4,y-6,x,y);c.quadraticCurveTo(x+5,y-9,x+17,y-10);c.stroke();
  }
 }
 return canvas.toDataURL('image/jpeg',.92);
}

function setupBackgrounds(){
 const dialog=$('#backgrounds'),simple=$('#simple'),input=$('#photoFiles'),status=$('#photoStatus');
 const scenes=new Map([
  ['mountains',{name:'Mountain Lodge',src:'range.png'}],
  ['lake',{name:'Pine Lake',draw:()=>landscape(false)}],
  ['mesa',{name:'Red Mesa',draw:()=>landscape(true)}]
 ]);
 const photos=new Map(),shared=new Map();
 let selected=localStorage.digitalScene||'mountains';
 const minutes=$('#slideMinutes'),start=$('#startSlides'),edit=$('#editSlides'),stop=$('#stopSlides');
 let show=null,draft=null,timer;
 try{
  const saved=JSON.parse(localStorage.getItem('digitalSlideshow'));
  if(Array.isArray(saved?.ids)&&saved.ids.length>=2&&saved.ids.every(id=>typeof id==='string')
    &&Number.isSafeInteger(saved.minutes)&&saved.minutes>0&&Number.isFinite(saved.since))show=saved;
 }catch{/* A damaged preference should not prevent the dashboard from loading. */}
 const available=id=>scenes.has(id)||photos.has(id)||shared.has(id);
 const usesHub=()=>selected.startsWith('hub-')||show?.ids.some(id=>id.startsWith('hub-'));
 function mark(button){
  const id=button.dataset.scene;
  button.setAttribute('aria-pressed',draft?draft.has(id):selected===id);
  if(draft?.has(id))button.dataset.order=[...draft].indexOf(id)+1;
  else delete button.dataset.order;
 }
 function updateSlideControls(){
  dialog.classList.toggle('editing',!!draft);
  $('#slideActions').hidden=!!draft;
  $('#slideBar').hidden=!draft;
  edit.textContent=show?'Edit slideshow':'Create slideshow';
  stop.hidden=!show;
  $('#slideSummary').textContent=draft?'Tap at least two photos or scenes in playback order. Tap again to deselect.':
   show?'Slideshow on this display · '+show.ids.length+' backgrounds · every '+show.minutes+' min. Choose one background to stop.':
   'Choose one background or create a slideshow for this display.';
  if(draft){
   const missing=[...draft].filter(id=>!available(id)).length;
   $('#slideCount').textContent=draft.size+' selected'+(missing?' · '+missing+' unavailable':'');
   $('#clearSlides').disabled=!draft.size;
   start.textContent=show?'Save slideshow':'Start slideshow';
   start.disabled=draft.size<2||missing>0||!minutes.validity.valid||!Number.isSafeInteger(minutes.valueAsNumber);
  }
  dialog.querySelectorAll('[data-scene]').forEach(mark);
 }
 function single(id){
  clearTimeout(timer);
  show=null;
  localStorage.removeItem('digitalSlideshow');
  localStorage.digitalScene=id;
  // On startup the remaining photo may still be loading from the other gallery.
  if(available(id))display(id);
  else{display('mountains');selected=id}
 }
 // Use elapsed time so a suspended tab or a reload resumes at the right slide.
 function rotate(){
  clearTimeout(timer);
  if(!show)return;
  const ids=show.ids.filter(available);
  const period=show.minutes*60000,elapsed=Math.max(0,Date.now()-show.since);
  const next=ids.length?ids[Math.floor(elapsed/period)%ids.length]:'mountains';
  if(next!==selected)display(next);
  timer=setTimeout(rotate,Math.min(2147483647,period-elapsed%period));
  if(dialog.open)updateSlideControls();
 }
 // Prune only after a successful read of that gallery. A network error
 // must not erase shared selections or an in-progress edit.
 function reconcile(prefix){
  const missing=id=>id.startsWith(prefix)&&!available(id);
  if(draft)for(const id of draft)if(missing(id))draft.delete(id);
  if(!show)return;
  if(show.ids.some(missing)){
   show.ids=show.ids.filter(id=>!missing(id));
   if(show.ids.length<2){
    single(show.ids[0]||'mountains');
    return;
   }
   localStorage.digitalSlideshow=JSON.stringify(show);
  }
  rotate();
 }
 edit.onclick=()=>{
  draft=new Set(show?.ids||[]);
  minutes.value=show?.minutes??5;
  updateSlideControls();
 };
 minutes.oninput=updateSlideControls;
 $('#clearSlides').onclick=()=>{draft.clear();updateSlideControls()};
 $('#cancelSlides').onclick=()=>{draft=null;updateSlideControls()};
 dialog.addEventListener('close',()=>{draft=null});
 stop.onclick=()=>{single(available(selected)?selected:'mountains');updateSlideControls()};
 start.onclick=()=>{
  show={ids:[...draft],minutes:minutes.valueAsNumber,since:Date.now()};
  localStorage.digitalSlideshow=JSON.stringify(show);
  draft=null;
  rotate();
  setTheme('lodge');
  dialog.close();
 };
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)rotate()});
 function source(scene){return scene.src??=scene.draw()}
 function display(id){
  selected=id;
  const scene=scenes.get(id)||photos.get(id)||shared.get(id);
  simple.classList.toggle('customScene',id!=='mountains');
  if(id==='mountains')simple.style.removeProperty('--scene');
  else simple.style.setProperty('--scene','url("'+source(scene)+'")');
 }
 function tile(id,scene){
  const box=document.createElement('div'),button=document.createElement('button'),img=new Image();
  img.loading='lazy';img.src=source(scene);img.alt='';
  button.append(img,scene.name);
  button.dataset.scene=id;
  mark(button);
  button.onclick=()=>{
   if(draft){
    if(!draft.delete(id))draft.add(id);
    updateSlideControls();
    return;
   }
   single(id);
   setTheme('lodge');
   dialog.close();
  };
  box.append(button);
  return box;
 }
 const photoHeaders={'X-Station-Photo':'1'};
 let generation=0;
 async function refreshGallery(){
  const current=++generation;
  try{
   const response=await fetch('/api/photos',{signal:AbortSignal.timeout(12000)});
   if(!response.ok)throw Error();
   const rows=await response.json();
   if(current!==generation)return;
   const changed=rows.length!==shared.size||rows.some(row=>!shared.has('hub-'+row.id));
   shared.clear();
   for(const {id,number} of rows)shared.set('hub-'+id,{name:'Photo '+number,src:'/api/photos/'+id});
   reconcile('hub-');
   if(!show&&selected.startsWith('hub-')){
    if(!shared.has(selected)){
     if(localStorage.digitalScene===selected)localStorage.removeItem('digitalScene');
     display('mountains');
    }else if(changed)display(selected);
   }
   $('#hubStatus').textContent=rows.length?rows.length+' of 50 photos':'No station photos yet.';
   if(dialog.open&&changed)render();
  }catch{
   if(current===generation)$('#hubStatus').textContent='Cannot reach the hub gallery. Reopen to retry.';
  }
 }
 async function upload(blob){
  const response=await fetch('/api/photos',{method:'POST',headers:photoHeaders,body:blob,signal:AbortSignal.timeout(65000)});
  if(response.status===409)throw Error('The hub gallery is full. Remove a photo first.');
  if(response.status===403)throw Error('Uploads blocked. Try the home network or check the remote proxy.');
  if(!response.ok)throw Error('The hub could not save the photo.');
 }
 function sharedTile(id,photo){
  const box=tile(id,photo),remove=document.createElement('button');
  remove.textContent='Remove from hub';
  remove.setAttribute('aria-label','Remove '+photo.name+' from hub');
  remove.onclick=async()=>{
   if(!confirm('Remove '+photo.name+' from the hub for everyone? Slideshows will skip it.'))return;
   try{
    const response=await fetch(photo.src,{method:'DELETE',headers:photoHeaders});
    if(!response.ok&&response.status!==404)throw Error();
    status.textContent='';
    await refreshGallery();
   }catch{status.textContent='Could not remove this hub photo. Try the home network.'}
  };
  box.append(remove);
  return box;
 }
 // Wait for commit so a quota failure never leaves a selectable but unsaved photo.
 function transaction(mode,operation){
  return new Promise((resolve,reject)=>{
   const tx=db.transaction('photos',mode);
   const request=operation(tx.objectStore('photos'));
   tx.oncomplete=()=>resolve(request.result);
   tx.onabort=()=>reject(tx.error);
  });
 }
 function render(){
  $('#scenes').replaceChildren(...Array.from(scenes,([id,scene])=>tile(id,scene)));
  $('#sharedPhotos').replaceChildren(...Array.from(shared,([id,photo])=>sharedTile(id,photo)));
  $('#photos').replaceChildren(...Array.from(photos,([id,photo])=>{
   const box=tile(id,photo),remove=document.createElement('button');
   remove.textContent='Remove';
   remove.setAttribute('aria-label','Remove '+photo.name);
   remove.onclick=async()=>{
    if(!confirm('Remove '+photo.name+' from this browser?'))return;
    try{
     await transaction('readwrite',store=>store.delete(photo.key));
     if(selected===id)display('mountains');
     if(localStorage.digitalScene===id)localStorage.removeItem('digitalScene');
     URL.revokeObjectURL(photo.src);
     photos.delete(id);reconcile('photo-');render();
    }catch{$('#localStatus').textContent='Could not remove this photo. Please try again.'}
   };
   const share=document.createElement('button');
   share.textContent='Share on hub';
   share.onclick=async()=>{
    if(!confirm('Share a copy of '+photo.name+' with everyone who can open this station?'))return;
    share.disabled=true;
    try{
     await upload(photo.blob);
     $('#localStatus').textContent='Shared on the hub. Your private copy is still here.';
     await refreshGallery();
    }catch(error){$('#localStatus').textContent=error.message}
    finally{share.disabled=false}
   };
   box.append(share,remove);
   return box;
  }));
  updateSlideControls();
 }
 $('#backgroundMenu').onclick=()=>{
  dismissMenu();render();dialog.showModal();refreshGallery();
 };
 setInterval(()=>{if(dialog.open||usesHub())refreshGallery()},30000);
 let db;
 const add=$('#addPhotos'),local=$('#localPhotos');
 local.disabled=true;
 async function restore(){
  db=await new Promise((resolve,reject)=>{
   const open=indexedDB.open('weather-backgrounds',1);
   open.onupgradeneeded=()=>open.result.createObjectStore('photos',{keyPath:'id',autoIncrement:true});
   open.onsuccess=()=>resolve(open.result);
   open.onerror=()=>reject(open.error);
  });
  const rows=await transaction('readonly',store=>store.getAll());
  for(const {id,name,blob} of rows)photos.set('photo-'+id,{name,blob,src:URL.createObjectURL(blob),key:id});
  reconcile('photo-');
  if(!show&&photos.has(selected))display(selected);
  else if(!show&&selected.startsWith('photo-'))display('mountains');
  local.disabled=false;
  if(dialog.open)render();
 }
 if(show){selected='mountains';rotate()}
 else if(scenes.has(selected))display(selected);
 if(usesHub())refreshGallery();
 restore().catch(()=>{$('#localStatus').textContent='Private storage is unavailable in this browser.'});
 let toHub=false;
 add.onclick=()=>{toHub=true;input.click()};
 local.onclick=()=>{toHub=false;input.click()};
 input.onchange=async()=>{
  const files=Array.from(input.files);
  input.value='';
  const hub=toHub;
  add.disabled=local.disabled=true;
  const feedback=hub?status:$('#localStatus');
  let failed=0,reason='';
  for(const file of files){
   feedback.textContent='Adding '+file.name+'…';
   try{
    if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>20*1024*1024)throw Error();
    const bitmap=await createImageBitmap(file);
    const scale=Math.min(1,2560/Math.max(bitmap.width,bitmap.height));
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(bitmap.width*scale));
    canvas.height=Math.max(1,Math.round(bitmap.height*scale));
    const ctx=canvas.getContext('2d');
    ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
    bitmap.close();
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.9));
    if(!blob)throw Error();
    if(hub){
     try{await upload(blob)}catch(error){reason=error.message;throw error}
     continue;
    }
    const name=file.name.replace(/\.[^.]+$/,'');
    const key=await transaction('readwrite',store=>store.add({name,blob}));
    photos.set('photo-'+key,{name,blob,src:URL.createObjectURL(blob),key});
   }catch{failed++}
  }
  if(hub)await refreshGallery();
  else render();
  add.disabled=false;local.disabled=!db;
  feedback.textContent=failed?failed+' photo(s) could not be added. '+(reason||'Check format, size and storage.'):
   hub?'Saved on the hub. Open Digital background on your display to select a photo.':'Select a photo below to use it.';
 };
}
setupBackgrounds();

const midnight=$('#midnight');
for(const [selector,prefix] of [['#nightOutside',''],['#nightInside','indoor-']]){
 historyTrigger($(selector+' .nightTemp'),prefix+'temperature');
 historyTrigger($(selector+' .nightTrend'),prefix+'temperature');
 historyTrigger($(selector+' .nightRh'),prefix+'humidity');
}
const nightDate=fmt({weekday:'long',month:'long',day:'numeric',year:'numeric'});
function renderNight(now){
 if(midnight.hidden)return;
 $('#nightDate').textContent=nightDate.format(now);
 $('#nightTime').textContent=time.format(now);
 const hour=3600000,start=now-hour;
 function display(el,device){
  const live=sensorReading(device,now),valid=Number.isFinite(live?.f);
  const inside=el.id==='nightInside',name=sensorRoom(inside);
  el.querySelector('.sensorRoom').textContent=sensorSubtitle(inside);
  const temp=el.querySelector('.nightTemp'),rh=el.querySelector('.nightRh');
  temp.querySelector('span').textContent=valid?temperature(live.f).toFixed(1):'—';
  temp.querySelector('small').textContent=valid?tempUnit:'';
  rh.querySelector('span').textContent=Number.isFinite(live?.rh)?Math.round(live.rh)+'%':'—';
  temp.setAttribute('aria-label',name+' temperature '+temp.textContent+' · Show history');
  rh.setAttribute('aria-label',name+' humidity '+rh.textContent+' · Show history');
  el.querySelector('.nightTrend').setAttribute('aria-label',name+' temperature trend · Show history');
  for(const button of el.querySelectorAll('button'))button.disabled=!device;
  const dayRows=sensorSeries(device).filter(([t,v])=>t>=now-dayMs&&t<=now&&Number.isFinite(v));
  renderNightRange(el.querySelector('.nightRange'),dayRows,live?.f);
  const rows=dayRows.filter(([t])=>t>=start);
  if(valid&&live.time>(rows.at(-1)?.[0]??start))rows.push([Math.min(now,live.time),live.f]);
  const series=displaySeries(rows),graph=el.querySelector('.nightTrend svg'),parts=[];
  let change=valid?'Gathering history':'Offline';
  if(series.length){
   const values=series.map(([,v])=>v),low=Math.min(...values),high=Math.max(...values);
   const x=t=>8+(graph.clientWidth-16)*(t-start)/hour;
   const y=v=>graph.clientHeight/2-((v-low)-(high-low)/2)*(graph.clientHeight-18)/Math.max(1,high-low);
   addTrace(parts,series,'currentColor',graph.clientWidth,x,y,{overview:true});
   if(valid&&series[0][0]-start<=180000){
    const delta=Number((values.at(-1)-values[0]).toFixed(1));
    change=delta?(delta>0?'↗ Rising ':'↘ Falling ')+Math.abs(delta).toFixed(1)+'°':'→ Steady';
   }
  }
  graph.innerHTML=parts.join('');
  el.querySelector('.nightChange').textContent=change+' · 1 hour';
 }
 display($('#nightOutside'),rotating.outside);
 display($('#nightInside'),rotating.inside);
}
function renderNightRange(range,rows,current){
 // Include a new extreme immediately, before the next minute is logged.
 const values=rows.map(([,f])=>f),online=Number.isFinite(current);
 if(online)values.push(current);
 const low=Math.min(...values),high=Math.max(...values);
 const label=f=>values.length?temperature(f).toFixed(1)+'°':'—';
 range.querySelector('b:first-child').textContent='Low '+label(low);
 range.querySelector('b:last-child').textContent='High '+label(high);
 range.classList.toggle('hasCurrent',online);
 if(online){
  const fraction=high===low ? 0.5 : (current-low)/(high-low);
  range.style.setProperty('--position',fraction*100+'%');
 }
}
new ResizeObserver(()=>renderNight(Date.now())).observe($('.nightPair'));

// Alpine redraws the terrain only when the light, conditions or viewport change.
// Four Seasons shares Alpine's weather and solar timing. The eight WebP
// backgrounds travel in style.css so existing offline installers receive them.
function paintCabin(c,w,h,sky,{gray,mist,clouds,snow}){
 const {season,day,twilight,elapsed}=sky;
 const canvas=c.canvas;
 canvas.dataset.cabin=['winter','spring','summer','autumn'][season]+(day?'-day':'-night');
 canvas.style.filter=gray?'saturate(.48) brightness(.82)':clouds?'saturate(.83)':'';
 // Cover the screen while keeping the cabin centered on narrow phones.
 const width=Math.max(w,h*16/9),height=width*9/16;
 const left=Math.min(0,Math.max(w-width,w*.57-width*.63)),top=(h-height)*.46;
 canvas.style.backgroundPosition=left/canvas.width*canvas.clientWidth+'px 46%';
 const smoke=$('#cabinSmoke');
 smoke.hidden=!(season===0||sky.frozen||snow);
 smoke.style.left=(left+width*.70)/w*100+'%';
 smoke.style.top=(top+height*.28)/h*100+'%';
 if(twilight&&!gray){
  const dawn=day?elapsed<.5:elapsed>.5;
  const light=c.createRadialGradient(w*.18,h*.25,0,w*.18,h*.25,w*.85);
  light.addColorStop(0,dawn?'#ffae7885':'#ff854880');
  light.addColorStop(1,day?'#32183859':'#56204522');
  c.fillStyle=light;c.fillRect(0,0,w,h);
 }
 if(clouds){
  const veil=c.createLinearGradient(0,0,0,h);
  veil.addColorStop(0,day?(gray?'#778596f5':'#c1cbd754'):(gray?'#253448f7':'#26375088'));
  veil.addColorStop(.38,gray?'#8895a435':'#ffffff00');
  veil.addColorStop(.60,mist?(day?'#dde3e8ad':'#9eaaba75'):'#8391a000');
  veil.addColorStop(1,'#8391a000');
  c.fillStyle=veil;c.fillRect(0,0,w,h);
 }
}
function paintAlpine(canvas,sky,condition){
 const {day,elapsed,twilight,phase}=sky;
 const wet=/rain|drizzle|snow|shower|ice pellet|sleet|thunder|freezing|flurr/i.test(condition);
 const snow=/snow|ice pellet|sleet|flurr/i.test(condition);
 const mist=/fog|mist|haze|smoke/i.test(condition);
 const gray=wet||mist||/overcast|mostly cloudy|broken/i.test(condition);
 const clouds=gray||/cloud|few|scatter|partly/i.test(condition);
 const scale=Math.min(1.5,devicePixelRatio,1600/canvas.clientWidth);
 const w=canvas.width=Math.round(canvas.clientWidth*scale),h=canvas.height=Math.round(canvas.clientHeight*scale);
 if(!w||!h)return;
 const c=canvas.getContext('2d');
 if(sky.season!=null){
  delete canvas.dataset.peak;
  paintCabin(c,w,h,sky,{gray,mist,clouds,snow});
  return snow?'snow':wet?'rain':'';
 }
 delete canvas.dataset.cabin;
 canvas.style.filter=canvas.style.backgroundPosition='';
 // Keep the ridge fixed across exposures. Weather takes precedence over
 // clear-sky light, with a blue wash over storm scenes after sunset.
 const dawn=day?elapsed<.5:elapsed>.5;
 const scene=snow?'snow':wet?'rain':gray?'cloud':
  twilight?(dawn?'dawn':'sunset'):!day?'night':clouds?'cloud':'day';
 canvas.dataset.peak=scene;
 if(gray&&!day){
  c.fillStyle=twilight?'#19275060':'#031738aa';
  c.fillRect(0,0,w,h);
 }
 if(mist){
  const fog=c.createLinearGradient(0,0,0,h);
  fog.addColorStop(0,'#c5cbd600');
  fog.addColorStop(.52,day?'#dde2e8ce':'#a6b3c570');
  fog.addColorStop(.86,'#c5cbd600');
  c.fillStyle=fog;c.fillRect(0,0,w,h);
 }
 if(!clouds&&!twilight&&w>h*1.3){
  // The summit starts 12% down. Keep the solar arc and lunar phase in
  // the clear portion of sky between the clock and the weather report.
  const x=w*(.24+.38*elapsed),y=h*(.105-.049*Math.sin(elapsed*Math.PI));
  const r=h*.021;
  const glow=c.createRadialGradient(x,y,0,x,y,r*5);
  glow.addColorStop(0,day?'#fff7d9ee':'#bddfff80');
  glow.addColorStop(1,'#ffffdd00');
  c.fillStyle=glow;c.fillRect(x-r*5,y-r*5,r*10,r*10);
  c.fillStyle=day?'#fffbdc':'#263655';
  c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fill();
  if(!day){
   c.save();c.translate(x,y);c.scale(phase.angle<180?1:-1,1);
   c.beginPath();c.arc(0,0,r,-Math.PI/2,Math.PI/2);
   const k=cosDeg(phase.angle);
   c.ellipse(0,0,Math.abs(k)*r,r,0,Math.PI/2,Math.PI*1.5,k>0);
   c.fillStyle='#fff4db';c.fill();c.restore();
  }
 }
 return snow?'snow':wet?'rain':'';
}
let skyStation=null,skyDue=0,skyRequest,skyPoint;
async function requestSky(point,now){
 if(point!==skyPoint){
  skyRequest?.abort();
  skyPoint=point;skyRequest=skyStation=null;skyDue=0;
 }
 if(!point||skyRequest||now<skyDue)return;
 const request=skyRequest=new AbortController();
 try{
  const response=await fetch('/api/alpine',{signal:AbortSignal.any([request.signal,AbortSignal.timeout(35000)])});
  if(!response.ok)return;
  const data=await response.json();
  if(data.point===point&&skyRequest===request)skyStation=data.report;
 }catch{/* Keep a recent report during a brief network outage. */}
 finally{
  if(skyRequest===request){
   skyRequest=null;
   skyDue=Date.now()+(skyStation?300000:60000);
   renderAlpine(Date.now());
  }
 }
}
function alpineReport(now){
 if(skyStation&&now>=skyStation.at&&now-skyStation.at<=90*60000)
  return {text:skyStation.text,source:'NWS · '+skyStation.id+' · Observed '+time.format(skyStation.at)};
 const hourly=forecastData?.hourly;
 if(hourly?.text&&hourly.start<=now&&now<hourly.end)return {text:hourly.text,source:'NWS hourly forecast'};
 return null;
}
const alpine=$('#alpine'),terrain=$('#terrain');
let landscapeKey='';
for(const [id,prefix] of [['#alpineOutside',''],['#alpineInside','indoor-']]){
 historyTrigger($(id+' .alpineTemp'),prefix+'temperature');
 historyTrigger($(id+' .alpineRh'),prefix+'humidity');
}
function renderAlpine(now){
 if(alpine.hidden)return;
 $('#alpineClock').textContent=time.format(now);
 $('#alpineDate').textContent=date.format(now);
 for(const [id,inside] of [['#alpineOutside',false],['#alpineInside',true]]){
  const device=inside?rotating.inside:rotating.outside,live=sensorReading(device,now);
  const name=sensorRoom(inside),el=$(id);
  el.querySelector('b').textContent=sensorSubtitle(inside)||name;
  const temp=el.querySelector('.alpineTemp'),rh=el.querySelector('.alpineRh');
  temp.textContent=Number.isFinite(live?.f)?temperature(live.f).toFixed(1)+tempUnit:'—';
  rh.querySelector('span').textContent=Number.isFinite(live?.rh)?Math.round(live.rh)+'%':'—';
  temp.disabled=rh.disabled=!device;
  temp.setAttribute('aria-label',name+' temperature '+temp.textContent+' · Show history');
  rh.setAttribute('aria-label',name+' humidity '+rh.textContent+' · Show history');
 }
 const location=settings?.location;
 void requestSky(forecastPoint,now);
 const report=alpineReport(now);
 const condition=report?.text||'';
 $('#alpineCondition').textContent=condition||'Sky unavailable';
 $('#alpineSource').textContent=report?.source||(location?'Daylight only':'Set location in Settings');
 const frozen=sensorReading(rotating.outside,now)?.f<=32;
 const month=new Date(ordinal(now)*dayMs).getUTCMonth();
 const season=activeTheme==='seasons'?(Math.floor(((month+1)%12)/3)+(location?.latitude<0?2:0))%4:null;
 $('#seasonLabel').textContent=season===null?'':['Winter','Spring','Summer','Autumn'][season];
 const key=[season,Math.floor(now/60000),condition,frozen,settings?.version,terrain.clientWidth,terrain.clientHeight].join('/');
 if(landscapeKey===key)return;
 landscapeKey=key;
 const interval=location&&skyInterval(now,location);
 const day=interval?.day??document.body.classList.contains('day'),elapsed=interval?.elapsed??.5;
 const twilight=interval&&Math.min(now-interval.start,interval.end-now)<(day?55:32)*60000;
 const effect=paintAlpine(terrain,{season,day,elapsed,twilight,frozen,phase:lunarPhase(now)},condition);
 const layer=$('#alpineWeather');
 if(layer.className!==effect){
  layer.className=effect;
  layer.replaceChildren();
  if(effect)for(let i=0;i<75;i++){
   const flake=document.createElement('i');
   flake.style.left=Math.random()*110+'%';
   flake.style.animationDelay=-Math.random()*6+'s';
   flake.style.animationDuration=(effect==='snow'?4:0.7)*(1+Math.random())+'s';
   flake.style.opacity=.25+Math.random()*.65;
   flake.style.top=Math.random()*100+'%';
   layer.append(flake);
  }
 }
}
new ResizeObserver(()=>renderAlpine(Date.now())).observe(terrain);

const glass=$('#glass');
for(const [selector,prefix] of [['#glassOutside',''],['#glassInside','indoor-']]){
 const card=$(selector);
 card.append($('#glassMetrics').content.cloneNode(true));
 for(const button of card.querySelectorAll('[data-metric]')){
  const key=button.dataset.metric;
  historyTrigger(button,prefix+key);
  if(key!=='temperature'){
   const caption=document.createElement('b');
   caption.textContent={humidity:'Humidity',dewpoint:'Dew point',pressure:'Pressure · hPa'}[key];
   button.append(caption);
  }
 }
}
function renderGlass(now){
 if(glass.hidden)return;
 $('#glassTime').textContent=time.format(now);
 $('#glassDate').textContent=date.format(now);
 $('#glassPlace').textContent=settings?.location?.name||'';
 for(const inside of [false,true]){
  const card=$(inside?'#glassInside':'#glassOutside');
  const device=inside?rotating.inside:rotating.outside;
  const live=sensorReading(device,now),name=sensorRoom(inside);
  card.querySelector('h2').textContent=name;
  card.querySelector('.glassGroup').textContent=inside?'Inside':'Outside';
  card.querySelector('.glassOffline').hidden=!!live;
  const degree=f=>Number.isFinite(f)?temperature(f).toFixed(1):'—';
  const values={
   temperature:degree(live?.f),
   humidity:Number.isFinite(live?.rh)?Math.round(live.rh)+'%':'—',
   pressure:Number.isFinite(live?.hpa)?live.hpa.toFixed(1):'—',
   dewpoint:Number.isFinite(live?.dewpoint)?degree(live.dewpoint)+'°':'—'
  };
  for(const button of card.querySelectorAll('[data-metric]')){
   const key=button.dataset.metric,value=values[key];
   const unit=value==='—'?'':key==='temperature'?tempUnit:key==='pressure'?' hPa':'';
   button.disabled=!device;
   button.querySelector('span').textContent=value;
   if(key==='temperature'){
    button.querySelector('sup').textContent=unit;
    button.classList.toggle('longNumber',value.length>4);
   }
   button.title=name+' '+(key==='dewpoint'?'dew point':key)+' '+value+unit+' · Show history';
   button.setAttribute('aria-label',button.title);
  }
  const rows=sensorSeries(device).filter(([t,v])=>t>=now-dayMs&&t<=now&&Number.isFinite(v));
  if(Number.isFinite(live?.f)&&live.time>(rows.at(-1)?.[0]??now-dayMs))rows.push([Math.min(live.time,now),live.f]);
  const graph=card.querySelector('.glassLine'),parts=[];
  const values24=rows.map(r=>r[1]),lo=Math.min(...values24),hi=Math.max(...values24);
  if(rows.length){
   const x=t=>7+226*(t-now+dayMs)/dayMs;
   const y=f=>42-33*(2*f-lo-hi)/Math.max(1,hi-lo);
   addTrace(parts,rows,'currentColor',240,x,y,{overview:true});
  }
  graph.innerHTML=parts.join('');
  card.querySelector('.glassRange').textContent=rows.length?'↓ '+degree(lo)+'°   ↑ '+degree(hi)+'°':'Gathering history';
 }
}

// The stars are decorative. The moon and solar events use the station clock.
const observatory=$('#observatory');
function starField(){
 if(observatory.hidden)return;
 const canvas=$('#starField'),c=canvas.getContext('2d');
 const scale=Math.min(devicePixelRatio,1.5,1800/canvas.clientWidth);
 const w=canvas.width=canvas.clientWidth*scale,h=canvas.height=canvas.clientHeight*scale;
 let seed=731;
 const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
 function star(x,y,r,bright){
  c.fillStyle=bright?'#fff7d9':'#b9dfff';
  c.beginPath();c.arc(x,y,r,0,2*Math.PI);c.fill();
  if(bright){
   c.fillStyle='#c9eaff91';
   c.fillRect(x-r*3,y-.45,r*6,.9);c.fillRect(x-.45,y-r*3,.9,r*6);
  }
 }
 for(let i=0;i<w*h/550;i++){
  c.globalAlpha=.18+rand()*.65;
  star(rand()*w,rand()*h,(.25+rand()**4)*scale,rand()<.035);
 }
 for(let i=0;i<w*h/130;i++){
  const x=rand(),y=.84-.77*x+(rand()+rand()+rand()-1.5)*.2;
  c.globalAlpha=.07+rand()*.29;star(w*x,h*y,rand()*.75*scale,false);
 }
 c.globalAlpha=1;
 for(const line of [[[4,9],[10,11],[16,16],[22,14],[30,19],[28,26],[21,23],[22,14]],[[69,13],[74,19],[80,8],[85,15],[91,10]],[[70,84],[81,78],[88,85],[94,75]]]){
  c.beginPath();
  for(const [x,y] of line)c.lineTo(x*w/100,y*h/100);
  c.strokeStyle='#97cbff55';c.lineWidth=scale;c.stroke();
  for(const [x,y] of line)star(x*w/100,y*h/100,1.6*scale,true);
 }
}
new ResizeObserver(starField).observe($('#starField'));

// Build a mottled surface once. Lighting is the dot product with the sun direction.
let lunarTexture,lastMoonAngle;
function paintMoon(angle){
 const canvas=$('#observatoryMoon'),ctx=canvas.getContext('2d'),size=canvas.width;
 const step=Math.round(angle*10)/10;
 if(lastMoonAngle===step)return;
 lastMoonAngle=step;
 if(!lunarTexture){
  let seed=95;
  const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  ctx.fillStyle='#b9b9b9';ctx.fillRect(0,0,size,size);
  for(const [x,y,r] of [[.2,.42,.17],[.34,.29,.14],[.45,.49,.09],[.65,.34,.085],[.73,.45,.1],[.86,.35,.05],[.23,.61,.074]]){
   for(let i=0;i<130;i++){
    ctx.fillStyle='rgba(20,20,20,.052)';
    ctx.beginPath();ctx.arc(size*(x+(rand()-.5)*r*2),size*(y+(rand()-.5)*r*2),size*r*rand()*.53,0,7);ctx.fill();
   }
  }
  for(let i=0;i<9500;i++){
   const x=rand()*size,y=rand()*size,r=.5+rand()**9*size*.017;
   ctx.fillStyle=rand()<.5?'#fafafa30':'#24242429';
   ctx.beginPath();ctx.arc(x,y,r,0,7);ctx.fill();
   ctx.strokeStyle='#ffffff42';ctx.lineWidth=.7;ctx.beginPath();ctx.arc(x,y,r,.2,2.8);ctx.stroke();
  }
  // Mix fine surface grain and larger patches without changing the pattern on refresh.
  lunarTexture=ctx.getImageData(0,0,size,size).data;
  for(const n of [8,16,32,64,128]){
   const noise=Array.from({length:(n+1)**2},()=>rand()-.5);
   for(let i=0;i<size*size;i++){
    const x=(i%size)*n/size,y=Math.floor(i/size)*n/size;
    const j=Math.floor(y)*(n+1)+Math.floor(x);
    const sample=k=>noise[k]+(noise[k+1]-noise[k])*(x%1);
    lunarTexture[i*4]+=34*(sample(j)*(1-y%1)+sample(j+n+1)*(y%1));
   }
  }
 }
 const img=ctx.createImageData(size,size),pixels=img.data,sx=sinDeg(angle),sz=-cosDeg(angle);
 for(let i=0;i<size*size;i++){
  const x=2*((i%size)+.5)/size-1,y=2*(Math.floor(i/size)+.5)/size-1;
  const z2=1-x*x-y*y;
  if(z2<=0)continue;
  const z=Math.sqrt(z2),light=Math.max(0,x*sx+z*sz)**.32;
  const tone=lunarTexture[4*i]/180,lit=light*(.74+.26*z);
  pixels[4*i]=18+tone*(5+228*lit);
  pixels[4*i+1]=29+tone*(8+202*lit);
  pixels[4*i+2]=48+tone*(13+159*lit);
  pixels[4*i+3]=255;
 }
 ctx.putImageData(img,0,0);
}
function observatorySolar(now,location){
 const rise=$('#obsRise'),set=$('#obsSet'),bar=rise.parentElement.parentElement;
 const events=[];
 if(location){
  const today=ordinal(now);
  for(let i=-2;i<=2;i++){
   for(const [kind,at] of Object.entries(sunTimes(today+i,location))){
    if(Number.isFinite(at))events.push({kind,at});
   }
  }
 }
 events.sort((a,b)=>a.at-b.at);
 const last=events.findLast(e=>e.at<=now);
 const night=last?.kind==='set';
 const first=night?set.parentElement:rise.parentElement;
 if(bar.firstElementChild!==first)bar.prepend(first);
 function describe(event,past=false){
  if(!location)return 'Set location';
  if(!event)return 'No upcoming event';
  const minutes=past?Math.floor((now-event.at)/60000):Math.ceil((event.at-now)/60000);
  const duration=(minutes>=60?Math.floor(minutes/60)+'h ':'')+minutes%60+'m';
  return time.format(event.at)+' · '+(past?(minutes?duration+' ago':'just now'):'in '+duration);
 }
 rise.textContent=describe(events.find(e=>e.kind==='rise'&&e.at>now));
 set.textContent=night?describe(last,true):describe(events.find(e=>e.kind==='set'&&e.at>now));
}
function renderObservatory(now){
 const phase=lunarPhase(now);
 $('#obsDate').textContent=nightDate.format(now);
 $('#obsTime').textContent=time.format(now);
 $('#obsPhase').textContent=phase.name;
 $('#obsLight').textContent=phase.percent+'% illuminated';
 paintMoon(phase.angle);
 observatorySolar(now,settings?.location);
 for(const inside of [false,true]){
  const dial=$(inside?'#obsInside':'#obsOutside');
  dial.querySelector('.obsName').textContent=sensorSubtitle(inside);
  renderDialValues(dial.querySelector('.obsTemp'),dial.querySelector('.obsRh'),inside,now);
 }
}
function renderDialValues(temp,humidity,inside,now){
 const device=inside?rotating.inside:rotating.outside,live=sensorReading(device,now);
 const name=sensorRoom(inside);
 const reading=Number.isFinite(live?.f)?temperature(live.f).toFixed(1):'—';
 temp.querySelector('span').textContent=reading;
 temp.classList.toggle('longNumber',reading.length>4);
 temp.querySelector('sup').textContent=reading==='—'?'':tempUnit;
 humidity.querySelector('span').textContent=live?(Number.isFinite(live.rh)?Math.round(live.rh)+'%':'—'):'Offline';
 temp.disabled=humidity.disabled=!device;
 temp.setAttribute('aria-label',name+' temperature '+temp.textContent+' · Show history');
 humidity.setAttribute('aria-label',name+' humidity '+humidity.textContent+' · Show history');
}
for(const [selector,prefix] of [['#obsOutside',''],['#obsInside','indoor-']]){
 historyTrigger($(selector+' .obsTemp'),prefix+'temperature');
 historyTrigger($(selector+' .obsRh'),prefix+'humidity');
}

const field=$('#fieldStation'),fieldRanges=field.querySelectorAll('[data-window]');
let fieldHours=Number(localStorage.fieldHours);
if(![1,6,24].includes(fieldHours))fieldHours=6;
for(const button of fieldRanges)button.onclick=()=>{
 fieldHours=Number(button.dataset.window);
 localStorage.fieldHours=fieldHours;
 renderField(Date.now());
};
for(const [id,prefix] of [['#fieldOutside',''],['#fieldInside','indoor-']]){
 const card=$(id);
 card.append($('#fieldInstruments').content.cloneNode(true));
 for(const b of card.querySelectorAll('[data-field]'))historyTrigger(b,prefix+b.dataset.field,true);
}
function fieldPlot(button,device,key,live,now){
 const start=now-fieldHours*3600000;
 const rows=sensorSeries(device,key).filter(([t,v])=>t>=start&&t<=now&&Number.isFinite(v));
 const value=key==='temperature'?live?.f:live?.hpa;
 if(Number.isFinite(value)&&live.time>(rows.at(-1)?.[0]??start))rows.push([Math.min(now,live.time),value]);
 const points=key==='temperature'?displaySeries(rows):rows;
 const parts=[],values=points.map(p=>p[1]),low=Math.min(...values),high=Math.max(...values);
 if(points.length){
  const x=t=>6+388*(t-start)/(now-start);
  const y=v=>45-37*(2*v-low-high)/Math.max(.2,high-low);
  addTrace(parts,points,'currentColor',400,x,y);
 }
 button.querySelector('svg').innerHTML=parts.join('');
 const unit=key==='temperature'?'°':'';
 button.querySelector('.fieldLimits').textContent=points.length?
  '↓ '+low.toFixed(1)+unit+'   ↑ '+high.toFixed(1)+unit:'No samples';
}
function renderField(now){
 if(field.hidden)return;
 $('#fieldTime').textContent=time.format(now);
 $('#fieldDate').textContent=date.format(now);
 for(const button of fieldRanges)button.setAttribute('aria-pressed',Number(button.dataset.window)===fieldHours);
 for(const inside of [false,true]){
  const card=$(inside?'#fieldInside':'#fieldOutside');
  const device=inside?rotating.inside:rotating.outside,live=sensorReading(device,now),name=sensorRoom(inside);
  card.querySelector('h2').textContent=name;
  card.classList.toggle('fieldOffline',!live);
  card.querySelector('.fieldLink').textContent=live?'Live · '+Math.max(0,Math.floor((now-live.time)/1000))+'s ago':device?'Offline':'Unassigned';
  const readings={
   temperature:[live?.f,tempUnit],humidity:[live?.rh,'%'],pressure:[live?.hpa,'hPa'],dewpoint:[live?.dewpoint,tempUnit]
  };
  for(const button of card.querySelectorAll('[data-field]')){
   const key=button.dataset.field,[raw,unit]=readings[key],valid=Number.isFinite(raw);
   const value=valid?displayValue(key,raw).toFixed(key==='humidity'?0:1):'—';
   button.disabled=!device;
   button.querySelector('.fieldValue').textContent=value;
   button.querySelector('.fieldUnit').textContent=valid?unit:'';
   button.title=name+' '+charts[key].title+' '+value+(valid?unit:'')+' · Show history';
   button.setAttribute('aria-label',button.title);
   if(key==='temperature'||key==='pressure')fieldPlot(button,device,key,live,now);
  }
 }
}

const almanac=$('#almanac');
const almClock=scheduleClock;
// A calendar day in Denver can span 23 or 25 hours. Skip a nonexistent hour.
function almanacYesterday(now,rows){
 const yesterday=ordinal(now)-1,clock=almClock.format(now);
 for(const hours of [24,23,25]){
  const target=now-hours*3600000;
  if(ordinal(target)!==yesterday||almClock.format(target)!==clock)continue;
  let best=null,distance=300001;
  for(let i=rows.length-1;i>=0;i--){
   const [at,f]=rows[i];
   if(at<target-300000)break;
   const gap=Math.abs(at-target);
   if(gap<distance&&Number.isFinite(f)&&ordinal(at)===yesterday){
    best=f;distance=gap;
   }
  }
  return best;
 }
 return null;
}
function almanacComparison(device,now,f){
 if(!device)return 'No sensor assigned';
 const key=device.id==='indoor'?'indoor-temperature':device.id==='outdoor'?'temperature':device.id+'/temperature';
 loadArchive(key);
 const entry=archives.get(key);
 if(entry.loading&&!entry.points)return 'Checking yesterday…';
 const prior=almanacYesterday(now,entry.points||[]);
 if(prior===null)return 'No reading yesterday';
 const before=temperature(prior);
 const delta=Math.round((temperature(f)-before)*10);
 const difference=delta===0?'Unchanged':(Math.abs(delta)/10).toFixed(1)+'° '+(delta>0?'warmer':'cooler');
 return before.toFixed(1)+'° · '+difference;
}
function almDuration(ms){
 const minutes=Math.round(ms/60000);
 return Math.floor(minutes/60)+'h '+minutes%60+'m';
}
function almDaylight(now,location){
 const day=ordinal(now);
 const today=location&&sunTimes(day,location,false);
 const previous=location&&sunTimes(day-1,location,false);
 const valid=s=>s&&Number.isFinite(s.rise)&&Number.isFinite(s.set);
 const duration=s=>s.set-s.rise;
 const ready=valid(today);
 const stamp=t=>time.format(Math.round(t/60000)*60000);
 $('#almRise').textContent=ready?stamp(today.rise):'—';
 $('#almSet').textContent=ready?stamp(today.set):'—';
 $('#almLength').textContent=ready?almDuration(duration(today)):location?(typeof today.rise==='string'?today.rise:'Unavailable'):'Set location';
 let change=location?'Comparison unavailable':'For local daylight times';
 if(ready&&valid(previous)){
  const delta=Math.round((duration(today)-duration(previous))/1000),s=Math.abs(delta);
  const amount=(s>=60?Math.floor(s/60)+'m ':'')+s%60+'s';
  change=delta===0?'Same as yesterday':amount+(delta>0?' gained':' lost')+' since yesterday';
 }
 $('#almChange').textContent=change;
 const interval=location&&skyInterval(now,location);
 const angle=Math.PI*(interval?.elapsed??.5);
 $('#almOrb').setAttribute('transform','translate('+(200-156*Math.cos(angle))+' '+(140-101*Math.sin(angle))+')');
 $('#almSun').style.display=interval&&!interval.day?'none':'';
 $('#almMoon').style.display=interval&&!interval.day?'':'none';
 $('#almRemaining').textContent=interval?almDuration(interval.end-now)+(interval.day?' until sunset':' until sunrise'):'Sun & Moon';
}
function renderAlmanac(now){
 if(almanac.hidden)return;
 $('#almDate').textContent=nightDate.format(now);
 $('#almTime').textContent=time.format(now);
 almDaylight(now,settings?.location);
 for(const inside of [false,true]){
  const card=$(inside?'#almIn':'#almOut'),device=inside?rotating.inside:rotating.outside;
  const live=sensorReading(device,now),name=sensorRoom(inside);
  card.querySelector('h2').textContent=name;
  const temp=live?temperature(live.f).toFixed(1):'—';
  card.querySelector('.almValue').textContent=temp;
  card.querySelector('sup').textContent=live?tempUnit:'';
  card.querySelector('.almHumidity').textContent=live?(Number.isFinite(live.rh)?Math.round(live.rh)+'% humidity':'Humidity unavailable'):device?'Offline':'Unassigned';
  card.querySelector('.almCompare').textContent=live?almanacComparison(device,now,live.f):'—';
  for(const button of card.querySelectorAll('button')){
   button.disabled=!device;
   button.setAttribute('aria-label',name+' '+button.textContent.trim()+' · Show '+button.dataset.alm+' history');
  }
 }
}
for(const inside of [false,true]){
 const card=$(inside?'#almIn':'#almOut');
 card.append($('#almReadings').content.cloneNode(true));
 for(const button of card.querySelectorAll('button'))historyTrigger(button,(inside?'indoor-':'')+button.dataset.alm,true);
}
// Engraved evergreen banks framing the valley.
for(let i=0;i<34;i++){
 const x=12+i*4.6,scale=(.32+.88*(1-i/34))*(.52+.6*Math.sin(i*17)**2);
 for(const side of [x,400-x]){
  const tree=document.createElementNS('http://www.w3.org/2000/svg','use');
  tree.setAttribute('href','#almPine');
  tree.setAttribute('transform','translate('+side+' '+(183+x*.3-36*scale)+') scale('+scale+')');
  $('#almForest').append(tree);
 }
}

const astrology=$('#astrology');
const zodiac=[
 ['Aries','M0 14C0-19-20-20-12-2M0 14C0-19 20-20 12-2','Your spark catches quickly today.','A little patience gives your bold idea room to grow.','A brave first step breaks the spell.','Your quick wit lightens a tense moment.','An old challenge looks smaller today.','A fresh start is within reach.','Your energy finds a willing partner.','A friendly contest brings out your best.'],
 ['Taurus','M-13-14Q0 1 13-14M0-6a10 10 0 1 0 .01 0','Something familiar brings an unexpected delight.','A slow start suits your steady hand today.','A familiar scent stirs a happy memory.','Your steady pace wins someone’s trust.','Small comforts carry extra weight today.','An hour outdoors restores your rhythm.','A little craftsmanship goes a long way.','A change of scenery suits you.'],
 ['Gemini','M-12-13Q0-8 12-13M-12 13Q0 8 12 13M-6-11V11M6-11V11','Two stray ideas fit together today.','A lively exchange may change your mind.','A chance remark starts a conversation.','Your playful side finds an audience.','A puzzle yields to a fresh question.','One good story leads to another.','A new connection sparks a bright idea.','Your words travel further than you expect.'],
 ['Cancer','M13-8Q-4-19-12-6a5 5 0 1 0 2-2M-13 8Q4 19 12 6a5 5 0 1 0-2 2','A small kindness makes home feel warmer.','An old memory points to a new tradition.','Home has an extra pull today.','Someone remembers a kindness of yours.','An open door brings good company.','You sense what a friend needs.','A treasured object has a story to tell.','Your intuition leads you back to family.'],
 ['Leo','M-7 2a6 6 0 1 0 .1 0C-18-18 11-19 7-3S6 16 14 9','Your enthusiasm draws a quiet admirer.','A generous gesture takes center stage.','Your warmth draws people together.','A creative risk feels easier today.','The room brightens when you speak up.','A friend mirrors your enthusiasm.','A little drama adds color to the day.','Someone takes courage from your example.'],
 ['Virgo','M-15-10q4-5 4 2V8M-11-7q7-12 7 0V8M-4-7q7-12 7 0V4q0 8 10 10M3-4q13-15 9 1Q10 8-2 13','One small adjustment clears a stubborn snag.','A detail you spotted earlier finally makes sense.','A loose end is easier to tie up today.','Your careful work earns a second look.','A quiet morning brings clarity.','Order emerges from an unlikely place.','A useful habit begins to take hold.','Your practical streak saves the day.'],
 ['Libra','M-14 10H14M-14 4H-5a9 9 0 1 1 10 0H14','A fair compromise comes into view.','Your eye for beauty finds a neglected corner.','An invitation brings two worlds together.','A gentle word restores balance.','The timing feels right for a truce.','A new perspective softens an old debate.','A shared pleasure doubles in value.','A small change brings harmony at home.'],
 ['Scorpio','M-15-10q4-5 4 2V8M-11-7q7-12 7 0V8M-4-7q7-12 7 0V4Q3 15 14 7M9 5l5 2-1 6','Your instincts pick up a change in tone.','A lingering question takes on a different meaning.','A secret talent comes to light.','A quiet moment reveals a pattern.','Your persistence begins to pay off.','An honest answer deepens a friendship.','You see the heart of a tangled story.','A hunch leads to a pleasant discovery.'],
 ['Sagittarius','M-12 12 12-12H1M12-12V-1M-12-3 3 12','A detour brings a welcome surprise.','Curiosity draws you beyond your usual circle.','A new horizon comes into view.','Today favors a little improvisation.','A story from afar captures your interest.','Your honesty clears the air.','An ordinary errand could turn into a trip.','A new skill is calling your name.'],
 ['Capricorn','M-15-8q5-11 7 1L-5 6Q-2-19 2-11L5 5a5 5 0 1 0 0-1Q4 14-6 14','A long effort begins to show its shape.','An old ambition feels possible again.','A milestone is closer than it looks.','Someone notices your quiet dedication.','A practical choice frees up your evening.','A patient teacher has a tip for you.','Your calendar has room for a surprise.','A promise kept brings satisfaction.'],
 ['Aquarius','M-15-2l8-7 4 6 8-7 4 6 6-5M-15 9l8-7 4 6 8-7 4 6 6-5','An unusual suggestion deserves a second look.','A shared experiment could lead to a new friendship.','A surprising idea finds an ally.','Today rewards a playful experiment.','A group project needs your imagination.','An old rule is ready for a rethink.','A stranger shares your curiosity.','A small invention makes life easier.'],
 ['Pisces','M-11-14Q4 0-11 14M11-14Q-4 0 11 14M-13 0H13','A passing daydream holds a useful clue.','Music may put a feeling into focus.','A vivid image stays with you today.','Your imagination finds a new outlet.','A quiet hour brings an unexpected answer.','A friend understands your unspoken wish.','An old melody brings back a little magic.','A softer approach opens a door.']
];
const zodiacAdvice=[
 'Invite a friend to help with the first step.','Leave a little time for an unexpected visitor.',
 'Write down the idea that keeps returning.','Take a different route on a familiar walk.',
 'Send a note to someone you miss.','Give a half-finished project ten quiet minutes.',
 'Ask one more question before you decide.','Let someone else choose the evening’s music.',
 'Share the good news you have been saving.','Make something by hand, just for the pleasure of it.',
 'Leave an open page in your plans for tomorrow.','Call the person who always makes you laugh.',
 'Give a favorite book another chance.','Name one thing you would like to learn this month.',
 'Make room for an unhurried conversation.','Take a moment to thank a quiet supporter.',
 'Spend a few minutes watching the sky change.','Try the simplest version of your plan first.',
 'Offer a specific compliment and see where it leads.','Put a small adventure on the calendar.',
 'Listen for the story behind a familiar saying.','Revisit a place you once loved.',
 'Let a small imperfection stand for today.','Tell someone what you appreciate about them.',
 'Sketch a new use for something you already own.','Set aside a little time before answering a request.',
 'Enjoy a meal without checking the clock.','Make the invitation you have been waiting for.',
 'Look through an old photograph album.','Try a new twist on a favorite recipe.',
 'Start with the part that makes you curious.'
];
let zodiacChoice=localStorage.zodiacSign,zodiacStamp='';
function zodiacSelect(name){
 if(name)localStorage.zodiacSign=name;
 else localStorage.removeItem('zodiacSign');
 zodiacChoice=name;
 zodiacStamp='';
 renderZodiac(Date.now());
}
$('#zSeason').onclick=()=>zodiacSelect('');
for(const [i,[name,path]] of zodiac.entries()){
 const button=document.createElement('button'),angle=i*30;
 button.className='zGlyph';
 button.style.left=(50+38*sinDeg(angle))+'%';
 button.style.top=(50-38*cosDeg(angle))+'%';
 button.setAttribute('aria-label',name);
 button.title=name;
 button.innerHTML='<svg viewBox="-18 -18 36 36" aria-hidden="true"><path d="'+path+'"/></svg>';
 button.onclick=()=>zodiacSelect(name);
 $('#zWheel').append(button);
 $('#zRays').insertAdjacentHTML('beforeend','<g transform="rotate('+angle+')"><path d="M0-123V-181" transform="rotate(15)"/><use href="#zRay"/><use href="#zRay" transform="rotate(15) scale(.8)"/><path d="M0-55V-90" transform="rotate(7.5)"/><path d="M0-55V-90" transform="rotate(-7.5)"/></g>');
}
function renderZodiac(now){
 const day=ordinal(now),picked=zodiac.findIndex(([name])=>name===zodiacChoice);
 const index=picked<0?Math.floor(((solarPosition(now).longitude%360+360)%360)/30):picked;
 const stamp=day+'/'+index;
 if(stamp===zodiacStamp)return;
 zodiacStamp=stamp;
 const sign=zodiac[index];
 $('#zSign').textContent=sign[0];
 // Coprime cycles pair eight sign-specific openings with 31 daily prompts.
 const choice=(day*13+index*7)%zodiacAdvice.length;
 $('#zText').textContent=sign[2+(day+index)%(sign.length-2)]+' '+zodiacAdvice[choice];
 astrology.querySelectorAll('.zGlyph').forEach((button,i)=>button.setAttribute('aria-pressed',i===index));
}
function renderAstrology(now){
 $('#zTime').textContent=time.format(now);
 $('#zDate').textContent=nightDate.format(now);
 renderZodiac(now);
 for(const inside of [false,true]){
  const panel=$(inside?'#zInside':'#zOutside');
  panel.querySelector('h2').textContent=sensorRoom(inside);
  renderDialValues(panel.querySelector('.zTemp'),panel.querySelector('.zRh'),inside,now);
 }
}
for(const [selector,prefix] of [['#zOutside',''],['#zInside','indoor-']]){
 historyTrigger($(selector+' .zTemp'),prefix+'temperature');
 historyTrigger($(selector+' .zRh'),prefix+'humidity');
}

// The sound is local to this page and unlocked by an explicit tap.
const departures=$('#departures'),depSound=$('#depSound');
const quietMotion=matchMedia('(prefers-reduced-motion: reduce)');
let flapAudio,flapBuffer,lastClack=0;
depSound.onclick=async()=>{
 const enable=depSound.getAttribute('aria-pressed')!=='true';
 depSound.disabled=true;
 try{
  if(enable){
   flapAudio??=new AudioContext();
   await flapAudio.resume();
   if(!flapBuffer){
    // Two brief impacts: the latch releases, then the flap lands.
    const rate=flapAudio.sampleRate;
    flapBuffer=flapAudio.createBuffer(1,Math.ceil(rate*.11),rate);
    const samples=flapBuffer.getChannelData(0);
    for(let i=0;i<samples.length;i++){
     const t=i/rate,age=t<.052?t:t-.052;
     const impact=(Math.random()-.5)*Math.exp(-age*420);
     const ring=Math.sin(2*Math.PI*(t<.052?1450:820)*age)*Math.exp(-age*190);
     samples[i]=(.32*impact+.07*ring)*(t<.052?.65:1);
    }
   }
  }else await flapAudio?.suspend();
  depSound.setAttribute('aria-pressed',enable);
  depSound.querySelector('span').textContent=enable?'Clicks on':'Clicks off';
  if(enable)flapClick(1);
 }catch{
  depSound.setAttribute('aria-pressed','false');
  depSound.querySelector('span').textContent='No audio';
 }finally{depSound.disabled=false}
};
function flapClick(count){
 if(!count||demoHome||document.hidden||departures.hidden||$('dialog[open]')||!panel.hidden||
    depSound.getAttribute('aria-pressed')!=='true'||flapAudio?.state!=='running')return;
 const now=flapAudio.currentTime;
 if(now<lastClack)return;
 lastClack=now+.32;
 for(let i=0;i<Math.min(count,4);i++){
  const hit=flapAudio.createBufferSource();
  hit.buffer=flapBuffer;
  hit.playbackRate.value=1-.055*i;
  hit.connect(flapAudio.destination);
  hit.start(now+.068*i);
 }
}
// Each changed tile folds its old upper half down onto its new lower half.
function flaps(host,text){
 const value=text.toUpperCase();
 if(host.dataset.value===value)return 0;
 const first=host.dataset.value===undefined;
 host.dataset.value=value;
 host.setAttribute('aria-label',text);
 const chars=Array.from(value);
 while(host.childElementCount>chars.length)host.lastElementChild.remove();
 let changed=0;
 for(const [index,char] of chars.entries()){
  let tile=host.children[index];
  if(!tile){
   tile=document.createElement('i');
   tile.setAttribute('aria-hidden','true');
   host.append(tile);
  }
  const old=tile.dataset.face;
  if(old===char)continue;
  tile.dataset.face=char;
  tile.textContent=char;
  // Stagger the clock, place names and weekday tiles on entry.
  if(first&&host.closest('#depRows')&&host.previousElementSibling)continue;
  if(!quietMotion.matches){
   const fold=document.createElement('span');
   const base=document.createElement('span');
   base.className='depBase';
   base.textContent=old||' ';
   fold.append(base);
   fold.dataset.old=old||' ';
   fold.dataset.next=char;
   fold.style.setProperty('--lag',Math.min(changed,9)*28+'ms');
   fold.onanimationend=e=>{if(e.animationName==='depLand')fold.remove()};
   tile.append(fold);
  }
  changed++;
 }
 return changed;
}
for(const [id,prefix] of [['#depOut',''],['#depIn','indoor-']]){
 for(const button of $(id).querySelectorAll('[data-dep]'))historyTrigger(button,prefix+button.dataset.dep,true);
}
const depRows=$('#depRows');
const depDay=fmt({weekday:'short',month:'short',day:'numeric'});
function departureForecast(){
 const days=forecastPoint&&forecastData?.days;
 $('#depForecast').textContent=days?.length?(forecastData.stale?'Cached · ':'Forecast · ')+forecastIssue():'Forecast';
 if(!days?.length){
  depRows.textContent=!forecastPoint?'Set a station location for the five-day forecast':
   forecastRequest?'Getting the forecast…':'Forecast unavailable';
  return 0;
 }
 if(!depRows.firstElementChild)depRows.replaceChildren();
 while(depRows.childElementCount>days.length)depRows.lastElementChild.remove();
 let changed=0;
 for(const [i,day] of days.entries()){
  let row=depRows.children[i];
  if(!row){
   row=document.createElement('button');
   row.setAttribute('aria-haspopup','dialog');
   row.innerHTML='<span></span>'.repeat(5);
   depRows.append(row);
  }
  const [first,night]=day.periods,low=first.day?night:first;
  const label=i?forecastDate(day,'short'):first.day?'Today':'Tonight';
  const chance=first.chance==null?'—':first.chance+'%';
  const high=first.day?forecastTemp(first)+'°':'—',minimum=low?forecastTemp(low)+'°':'—';
  const words=first.summary.length>24?first.summary.replace(/thunderstorms/ig,'T-storms').replace(/partly/ig,'Ptly'):first.summary;
  const limit=departures.clientWidth<620?23:24;
  const summary=words.length>limit?words.slice(0,limit-1).trimEnd()+'…':words;
  for(const [j,part] of [label,summary,high,minimum,chance].entries())changed+=flaps(row.children[j],part);
  row.title=first.summary;
  row.setAttribute('aria-label',[label,first.summary,'High '+high,'Low '+minimum,'Precipitation '+chance].join(', '));
  row.onclick=()=>openForecast(day);
 }
 return changed;
}
function renderDepartures(now){
 if(departures.hidden)return;
 const [digits,period]=time.format(now).split(/\s+/);
 $('#depDate').textContent=depDay.format(now);
 let changed=flaps($('#depTime'),digits.padStart(5,'0'))+flaps($('#depPeriod'),period||'');
 for(const inside of [false,true]){
  const card=$(inside?'#depIn':'#depOut'),device=inside?rotating.inside:rotating.outside;
  const name=sensorRoom(inside),live=sensorReading(device,now);
  const room=card.querySelector('.depName span');
  changed+=flaps(room,name.length>12?name.slice(0,11)+'…':name);
  for(const button of card.querySelectorAll('[data-dep]')){
   const key=button.dataset.dep;
   const value=key==='temperature'?(Number.isFinite(live?.f)?temperature(live.f).toFixed(1)+tempUnit:'—'):
    !live?(device?'Offline':'—'):Number.isFinite(live.rh)?Math.round(live.rh)+'%':'—';
   changed+=flaps(button,value);
   button.disabled=!device;
   button.setAttribute('aria-label',name+' '+key+' '+value+' · Show history');
  }
 }
 flapClick(changed+departureForecast());
}
new ResizeObserver(()=>renderDepartures(Date.now())).observe(departures);

// The Weather Gazette uses the same local calendar as the dashboard clock.
const gazette=$('#gazette');
for(const inside of [false,true]){
 const card=$(inside?'#gzIn':'#gzOut');
 card.innerHTML='<div><small></small><strong></strong></div><button></button><button></button>';
 card.querySelector('small').textContent=inside?'Inside':'Outside';
 historyTrigger(card.children[1],(inside?'indoor-':'')+'temperature',true);
 historyTrigger(card.children[2],(inside?'indoor-':'')+'humidity',true);
}
for(let i=0;i<23;i++){
 const x=i*4.3,scale=(1-i/24)*(.8+1.6*Math.sin(i*8)**2);
 for(const side of [x,400-x]){
  const pine=document.createElementNS('http://www.w3.org/2000/svg','use');
  pine.setAttribute('href','#almPine');
  pine.setAttribute('transform','translate('+side+' '+(151+x*.22-36*scale)+') scale('+scale+')');
  $('#gzForest').append(pine);
 }
}
function gazetteSky(edition){
 if(gazette.dataset.edition===edition)return;
 gazette.dataset.edition=edition;
 const night=edition==='Evening',y=edition==='Morning'?70:42;
 const rays=Array.from({length:90},(_,i)=>night?
  '<circle fill="currentColor" cx="'+(i*151%400)+'" cy="'+((i*i*11+i*47)%103)+'" r="'+(i%3*.5+.4)+'"/>':
  '<path stroke="currentColor" opacity=".55" transform="rotate('+i*4+')" d="M0 32V'+(100+i%7*15)+'"/>').join('');
 $('#gzSky').innerHTML=night?rays+'<path fill="var(--accent)" d="M296 15a33 33 0 1 0 30 46A34 34 0 0 1 296 15"/>':
  '<g transform="translate(285 '+y+')">'+rays+'<circle r="27" fill="var(--accent)"/></g>';
}
function gazetteStory(edition,live,period){
 const f=live?.f,valid=Number.isFinite(f);
 const degrees=n=>temperature(n).toFixed(1)+tempUnit;
 const when=edition==='Morning'?'morning':edition==='Afternoon'?'afternoon':'evening';
 let reading='';
 let title='The '+edition+' Report';
 if(valid){
  title=f<=32?'A Freezing '+edition:f>=90?'Heat Marks the '+edition:
   f<50?'A Chilly '+edition:f<65?'A Cool '+edition:f<78?'A Mild '+edition:'A Warm '+edition;
  const moisture=Number.isFinite(live.rh)?', with humidity at '+Math.round(live.rh)+'%':'';
  reading=(edition==='Morning'?'The morning air is ':edition==='Afternoon'?'The afternoon temperature stands at ':'The evening reading is ')+degrees(f)+moisture+'.';
 }
 if(period){
  const label=period.day?'daytime':period.early?'early morning':'overnight';
  const summary=period.summary.toLowerCase()
   .replace(/(slight chance|chance) (?!of )/g,'$1 of ')
   .replace(/(^| then )((?:slight )?chance of )/g,'$1a $2');
  const event=[[/thunder/,'Thunderstorms'],[/snow|flurr/,'Snow'],[/sleet|freezing rain/,'Ice'],[/rain|shower|drizzle/,'Rain'],[/fog/,'Fog'],[/sunny/,'Sunshine'],[/clear/,'Clear Skies'],[/cloud/,'Clouds']].find(([pattern])=>pattern.test(summary));
  if(event&&(!valid||edition!=='Morning')&&!/slight|chance|possible|isolated/.test(summary))
   title=event[1]+' in the '+(period.day?(edition==='Evening'?'Daytime':edition):'Overnight')+' Forecast';
  const target=forecastTemp(period)+tempUnit;
  const chance=period.chance==null||summary.length>45?'':' The chance of precipitation is '+period.chance+'%.';
  const range=(period.day?'a high of ':'a low of ')+target;
  const outlook=edition==='Morning'?'The '+label+' forecast calls for '+range+'. Expect '+summary+'.':
   edition==='Afternoon'?'Forecasters expect '+range+'. The '+label+' outlook is '+summary+'.':
   'The '+label+' outlook is '+summary+', with '+range+'.';
  return [title,(edition==='Morning'?[reading,outlook+chance]:[outlook+chance,reading]).filter(Boolean).join(' ')];
 }
 return [title,reading||'Awaiting an outdoor reading and a current forecast for this '+when+'’s report.'];
}
function renderGazette(now){
 if(gazette.hidden)return;
 const hour=Number(almClock.format(now).split(':')[0]);
 const edition=hour<5||hour>=18?'Evening':hour<12?'Morning':'Afternoon';
 gazetteSky(edition);
 $('#gzIssue').textContent='No. '+(ordinal(now)-Date.UTC(2026,0,1)/dayMs+1);
 $('#gzEdition').textContent=edition+' Edition';
 $('#gzDate').textContent=nightDate.format(now);
 $('#gzTime').textContent=time.format(now);
 let outdoor;
 for(const inside of [false,true]){
  const card=$(inside?'#gzIn':'#gzOut'),device=inside?rotating.inside:rotating.outside;
  const live=sensorReading(device,now),name=sensorRoom(inside);
  if(!inside)outdoor=live;
  card.querySelector('strong').textContent=name;
  const values=[Number.isFinite(live?.f)?temperature(live.f).toFixed(1)+tempUnit:'—',
   Number.isFinite(live?.rh)?Math.round(live.rh)+'% RH':live?'—':device?'Offline':'Unassigned'];
  for(const [i,b] of card.querySelectorAll('button').entries()){
   b.textContent=values[i];
   b.disabled=!device;
   b.setAttribute('aria-label',name+' '+values[i]+' · Show '+(i?'humidity':'temperature')+' history');
  }
 }
 const stamp=new Date(ordinal(now)*dayMs).toISOString().slice(0,10);
 const days=forecastPoint?forecastData?.days.filter(d=>d.date>=stamp):null;
 const today=days?.find(d=>d.date===stamp);
 let period;
 if(today&&!forecastData.stale){
  if(hour<5&&today.early)period={...today.early,early:true};
  else period=today.periods.find(p=>p.day===(hour<18))||today.periods[0];
 }
 $('#gzByline').textContent=period?'Local report  ◆  NWS forecast':'Local report';
 const [title,story]=gazetteStory(edition,outdoor,period);
 $('#gzHeadline').textContent=title;
 $('#gzStory').textContent=story;
 const list=$('#gzDays');
 $('#gzCaption').textContent=days?.length?(forecastData.stale?'Cached':'The Outlook')+' · '+forecastIssue():'The Outlook';
 if(!days?.length){
  list.textContent=!forecastPoint?'Set a station location for the forecast.':forecastRequest?'Getting the forecast…':'Forecast unavailable';
  return;
 }
 if(!list.firstElementChild)list.replaceChildren();
 while(list.childElementCount>days.length)list.lastElementChild.remove();
 for(const [i,day] of days.entries()){
  const button=list.children[i]||list.appendChild(document.createElement('button'));
  const tonight=day===today&&hour>=18&&day.periods[1];
  const [first,night]=tonight?[tonight]:day.periods;
  const label=day===today?(first.day?'Today':'Tonight'):forecastDate(day,'short');
  const temps=forecastTemp(first)+'°'+(night?' / '+forecastTemp(night)+'°':'');
  const print=JSON.stringify([first.summary,first.day,label,temps]);
  if(button.dataset.print!==print){
   button.innerHTML=forecastIcon(first)+'<span></span><b></b>';
   button.querySelector('span').textContent=label;
   button.querySelector('b').textContent=temps;
   button.dataset.print=print;
  }
  button.setAttribute('aria-label',label+' · '+first.summary+' · '+temps);
  button.onclick=()=>openForecast(day);
 }
}

const themeLayouts={
 gazette:{section:'gazette',menu:'.gzMenu',title:'Weather Gazette'},
 departures:{section:'departures',menu:'.depMenu',title:'Departure Board'},
 seasons:{section:'alpine',menu:'.alpineMenu',title:'Four Seasons'},
 astrology:{section:'astrology',menu:'.zMenu',title:'Astrology'},
 almanac:{section:'almanac',menu:'.almMenu',title:'Almanac'},
 field:{section:'fieldStation',menu:'.fieldMenu',title:'Field Station'},
 lodge:{section:'simple',menu:'.simpleTop',title:'Digital'},
 vintage:{section:'simple',menu:'.simpleTop',title:'Analog'},
 data:{section:'',menu:'header',title:'Data View'},
 midnight:{section:'midnight',menu:'.nightMenu',title:'Midnight'},
 alpine:{section:'alpine',menu:'.alpineMenu',title:'Alpine'},
 glass:{section:'glass',menu:'.glassMenu',title:'Modern Glass'},
 observatory:{section:'observatory',menu:'.obsMenu',title:'Observatory'}
};
const initialTheme=localStorage.simpleView==='false'?'data':localStorage.theme;
mainTheme=Object.hasOwn(themeLayouts,initialTheme)?initialTheme:'lodge';
const startingPeriod=dailyThemes.enabled?currentPeriod(dailyThemes,Date.now()):null;
lastPeriod=startingPeriod?.key;
setTheme(startingPeriod?.theme??mainTheme);
let rotationTicks=0;
setInterval(()=>{
 followSchedule();
 const advance=++rotationTicks>=2&&!historyDialog.open&&!document.querySelector('[data-history]:active');
 if(advance)rotationTicks=0;
 clock(advance);
},5000);
setInterval(()=>{if(alertData?.checked)renderAlerts()},5000);
poll();

// Forecast Accuracy uses the hub archive only. Opening it never fetches NWS.
{
 const dialog=$('#accuracy'),kind=$('#accKind'),lead=$('#accLead'),range=$('#accRange');
 const prev=$('#accPrev'),next=$('#accNext'),status=$('#accStatus'),graph=$('#accGraph');
 const svg=$('#accGraph svg'),list=$('#accuracy tbody'),summary=$('#accSummary');
 const stamp=fmt({month:'short',day:'numeric',year:'numeric',hour:'numeric',timeZoneName:'short'});
 const hourLabel=fmt({hour:'numeric',timeZoneName:'short'});
 const lightButtons=$('#accLight').querySelectorAll('button');
 let offset=0,request,series,historyPage,light='all';
 for(const button of lightButtons)button.onclick=()=>{
  light=button.value;
  for(const option of lightButtons)option.setAttribute('aria-pressed',String(option===button));
  if(historyPage)render(historyPage);
 };
 function periodLight({type,from,to},location){
  if(type!=='hour')return type==='high'?'day':'night';
  // Keep sunrise/sunset hours out of both samples. An event at the
  // exclusive end of the period belongs to the following hour.
  const interval=skyInterval(from,location);
  if(interval)return to>interval.end?'mixed':interval.day?'day':'night';
  const {rise,set}=sunTimes(ordinal(from),location);
  if(rise===set)return rise==='Polar day'?'day':'night';
  return 'mixed';
 }
 function ranges(){
  const days=kind.value==='hourly'?[1,3,7]:[7,14,30];
  range.replaceChildren(...days.map(d=>new Option(d===1?'24 hours':d+' days',d*24)));
 }
 function open(){
  showTimedHistory(dialog);
  offset=0;
  load();
 }
 ranges();
 $('#accuracyMenu').onclick=()=>{dismissMenu();open()};
 $('#checkAccuracy').onclick=()=>{forecastDialog.close();open()};
 dialog.addEventListener('close',()=>request?.abort());
 for(const control of [kind,range,lead])control.onchange=()=>{
  if(control===kind)ranges();
  offset=0;
  load();
 };
 prev.onclick=()=>{offset+=Number(range.value);load()};
 next.onclick=()=>{offset-=Number(range.value);load()};
 $('#accRetry').onclick=load;
 async function load(){
  request?.abort();
  request=new AbortController();
  const {signal}=request;
  historyPage=null;
  const query=new URLSearchParams({kind:kind.value,hours:range.value,lead:lead.value,offset});
  $('#accuracyLocation').textContent=[settings?.location?.name,'NWS vs. '+outsideName,tempUnit].filter(Boolean).join(' · ');
  $('#accResults').hidden=$('#accRetry').hidden=true;
  $('#accWindow').textContent='';
  prev.disabled=next.disabled=true;
  status.textContent='Reading forecast history…';
  const timeout=setTimeout(()=>{if(!signal.aborted)request.abort('timeout')},12000);
  try{
   const response=await fetch('/api/history/accuracy?'+query,{signal});
   if(!response.ok)throw Error();
   const data=await response.json();
   if(!signal.aborted){
    historyPage=data;
    render(data);
   }
  }catch{
   if(signal.aborted&&signal.reason!=='timeout')return;
   status.textContent='Could not read the station history.';
   $('#accRetry').hidden=false;
  }finally{clearTimeout(timeout)}
 }
 const degrees=value=>value===null?'—':temperature(value).toFixed(1)+'°';
 const signed=value=>(value>=.05?'+':'')+(Math.abs(value)<.05?0:value).toFixed(1)+'°';
 function render({configured,first,start,end,rows}){
  $('#accWindow').textContent=stamp.format(start)+' – '+stamp.format(end);
  prev.disabled=!first||first>=start||offset+Number(range.value)>=400*24;
  next.disabled=!offset;
  if(!rows.length){
   status.textContent=!configured?'Set a station location in Settings to start comparisons.':
    !first?'Waiting for the first NWS forecast at this location.':
    'No completed forecast periods in this range. History began '+stamp.format(first)+'.';
   return;
  }
  series=null;
  list.replaceChildren();
  $('#accResults').hidden=true;
  if(light!=='all'){
   if(kind.value==='hourly'&&!settings?.location){
    status.textContent='Station location unavailable. Retry or select All Hours.';
    $('#accRetry').hidden=false;
    return;
   }
   rows=rows.filter(row=>periodLight(row,settings?.location)===light);
   if(!rows.length){
    const label=kind.value==='hourly'?(light==='day'?'full daylight hours':'full nighttime hours'):
     light==='day'?'daytime highs':'overnight lows';
    status.textContent='No completed '+label+' in this range. Try a longer range or All Hours.';
    return;
   }
  }
  $('#accRetry').hidden=true;
  const errors=[];
  for(const row of rows){
   const {forecast,actual,from,type}=row;
   const tr=list.insertRow(0);
   const diff=forecast===null||actual===null?null:temperature(forecast)-temperature(actual);
   if(diff!==null)errors.push(diff);
   const label=dayStamp.format(from)+' · '+(type==='hour'?hourLabel.format(from):type==='high'?'High':'Low');
   for(const value of ['',degrees(forecast),degrees(actual),diff===null?'—':signed(diff)])
    tr.insertCell().textContent=value;
   const details=document.createElement('details'),heading=document.createElement('summary');
   heading.textContent=label;
   details.append(heading,(row.captured?'Saved '+stamp.format(row.captured):'No eligible forecast')+' · '+row.samples+' readings');
   tr.cells[0].replaceChildren(details);
  }
  $('#accResults').hidden=false;
  const n=errors.length;
  summary.hidden=graph.hidden=!n;
  status.textContent=n?n+' of '+rows.length+' periods matched':
   rows.some(r=>r.forecast!==null)?'Waiting for enough outdoor readings to score a period.':
   'No forecast was saved this far ahead. Try a shorter lead time.';
  if(!n)return;
  const mean=fn=>errors.reduce((sum,e)=>sum+fn(e),0)/n;
  $('#accError').textContent=mean(Math.abs).toFixed(1)+'°';
  $('#accBias').textContent=signed(mean(e=>e));
  const within=freezing===0?1:2,percent=document.createElement('strong');
  percent.textContent=Math.round(100*mean(e=>Math.abs(e)<=within+1e-9))+'%';
  $('#accWithin').replaceChildren('Within '+within+'°',percent);
  series={rows,start,end};
  plot();
 }
 function plot(){
  if(!series||!svg.clientWidth||graph.hidden)return;
  const {rows,start,end}=series,w=svg.clientWidth;
  const paired=rows.filter(r=>r.actual!==null&&r.forecast!==null);
  const values=paired.flatMap(r=>[temperature(r.actual),temperature(r.forecast)]);
  const min=Math.floor(Math.min(...values))-1,max=Math.ceil(Math.max(...values))+1;
  const h=svg.clientHeight,left=w<520?44:68;
  const x=t=>left+(w-left-10)*(t-start)/(end-start),y=v=>18+(h-55)*(max-v)/(max-min);
  let markup='';
  for(let i=0;i<=4;i++){
   const v=min+(max-min)*i/4;
   markup+='<path stroke="var(--line)" d="M'+left+' '+y(v)+' H'+(w-10)+'"/><text x="'+(left-6)+'" y="'+(y(v)+4)+'" text-anchor="end">'+Number(v.toFixed(1))+'°</text>';
  }
  for(const fraction of [0,.5,1]){
   const t=start+(end-start)*fraction;
   markup+='<text x="'+x(t)+'" y="'+(h-10)+'" text-anchor="'+(fraction===0?'start':fraction===1?'end':'middle')+'">'+
    (end-start<=86400000?time.format(t):dayStamp.format(t))+'</text>';
  }
  for(const field of ['forecast','actual']){
   const forecast=field==='forecast',color=forecast?'var(--gold)':'#87dfd3';
   let path='',dots='',last;
   for(const r of paired){
    const a=x((r.from+r.to)/2),b=y(temperature(r[field]));
    path+=(last===r.from?' L':' M')+a+' '+b;
    dots+='<circle cx="'+a+'" cy="'+b+'" r="'+(paired.length>80?1.5:forecast?3.6:2.6)+'"/>';
    last=r.to;
   }
   markup+='<path fill="none" stroke="'+color+'" stroke-width="2" stroke-dasharray="'+(forecast?'5 4':'none')+'" d="'+path+'"/><g fill="'+color+'">'+dots+'</g>';
  }
  svg.innerHTML='<g fill="currentColor" font-size="11">'+markup+'</g>';
 }
 new ResizeObserver(plot).observe(svg);
}
