'use strict';
const $=id=>document.getElementById(id);
const secret=$('secret');
let selected, shift=false, symbols=false, busy=false;
function page(id){
 for(const panel of document.querySelectorAll('section'))panel.hidden=panel.id!==id;
}
function clearSecret(){
 secret.value='';
 secret.type='password';
 $('show').textContent='Show';
 shift=symbols=false;
}
async function request(path,body={}){
 busy=true;
 document.querySelectorAll('button,input').forEach(el=>{el.inert=true});
 try{
  const response=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json','X-Station-Setup':'1'},
   body:JSON.stringify(body),signal:AbortSignal.timeout(75000)});
  if(!response.ok)throw Error();
  return await response.json();
 }catch{return {error:'The Wi-Fi service did not respond. Please try again.'}}
 finally{busy=false;document.querySelectorAll('button,input').forEach(el=>{el.inert=false})}
}
function networkRow(ap){
 const button=document.createElement('button');
 const bars=document.createElementNS('http://www.w3.org/2000/svg','svg');
 bars.setAttribute('viewBox','0 0 26 20');
 bars.setAttribute('aria-label',ap.strength+'% signal');
 for(let i=0;i<4;i++){
  const bar=document.createElementNS(bars.namespaceURI,'rect');
  for(const [k,v] of Object.entries({x:7*i,y:15-i*5,width:5,height:5+i*5,rx:1,opacity:ap.strength>i*25?1:.2}))bar.setAttribute(k,v);
  bars.append(bar);
 }
 const name=document.createElement('span'),kind=document.createElement('small');
 name.textContent=ap.name;name.dir='auto';kind.textContent=ap.kind;
 button.append(bars,name,kind);
 button.disabled=ap.kind==='Unsupported'||ap.unavailable;
 button.onclick=()=>{
  clearSecret();selected=ap;page('entry');
  $('name').textContent=ap.name;
  const open=ap.kind==='Open';
  $('keys').hidden=$('password').hidden=open;
  $('hint').textContent=open?'This network has no password. Connect only if you trust it.':'Enter the network password. Capital letters matter.';
  if(!open){keyboard();secret.focus()}
 };
 return button;
}
async function scan(message=''){
 if(busy)return;
 clearSecret();page('choose');$('list').replaceChildren();$('current').hidden=true;
 $('status').textContent='Looking for nearby networks…';
 const result=await request('/scan');
 if(result.error){$('status').textContent=result.error;return}
 $('current').hidden=!result.current||result.paired;
 if(result.paired)for(const ap of result.networks)ap.unavailable=ap.kind==='Open';
 $('status').textContent=message||(result.current?'Connected to '+result.current:
  result.networks.length?'Choose your home network.':'No networks found. Move closer to your router and scan again.');
 if(result.paired&&!message)$('status').textContent='Choose a secured network with 2.4 GHz for the hub and both sensors.';
 $('list').replaceChildren(...result.networks.map(networkRow));
 $('list').scrollTop=0;
}
function type(key){
 if(busy)return;
 const start=secret.selectionStart,end=secret.selectionEnd;
 if(key==='Delete'){
  secret.setRangeText('',start===end?Math.max(0,start-1):start,end,'end');
 }else if(secret.value.length-(end-start)<64){
  secret.setRangeText(key,start,end,'end');
  if(shift){shift=false;keyboard()}
 }
 secret.focus();secret.scrollLeft=secret.scrollWidth;
}
function keyboard(){
 const rows=symbols?['1234567890','!@#$%^&*()','-_=+[]{}|~',";:'\",.<>/?",['ABC','\\','Space','`','Delete']]:
  ['1234567890','qwertyuiop','asdfghjkl',['Shift',...'zxcvbnm','Delete'],['#+=','-','Space','.','@']];
 $('keys').replaceChildren(...rows.map(row=>{
  const line=document.createElement('div');
  for(let key of row){
   const button=document.createElement('button');
   if(key.length===1&&shift)key=key.toUpperCase();
   button.textContent=key;
   if(key.length>1)button.className=key==='Space'?'space':'wide';
   if(key==='Shift')button.classList.toggle('on',shift);
   button.onpointerdown=e=>e.preventDefault();
   button.onclick=()=>{
    if(key==='Shift'){shift=!shift;keyboard()}
    else if(key==='#+='||key==='ABC'){symbols=!symbols;shift=false;keyboard()}
    else type(key==='Space'?' ':key);
   };
   line.append(button);
  }
  return line;
 }));
}
$('show').onclick=()=>{
 secret.type=secret.type==='text'?'password':'text';
 $('show').textContent=secret.type==='text'?'Hide':'Show';
};
async function join(){
 if(busy)return;
 if(selected.kind==='WPA2'&&secret.value.length<8){$('hint').textContent='Enter at least 8 characters for WPA2.';return}
 $('hint').textContent='Connecting… This may take up to a minute.';
 const pending=request('/join',{id:selected.id,password:secret.value});
 clearSecret();
 const result=await pending;
 if(result.error){await scan(result.error);return}
 page('success');$('connected').textContent=result.current;
 $('sensors').hidden=!result.paired;
 if(result.paired)await sensors(false);
}
async function sensors(retry){
 $('done').hidden=$('retry').hidden=$('change').hidden=true;
 $('progress').textContent='Keep both sensors powered on near the hub.';
 for(const role of ['indoor','outdoor'])$(role).textContent='Connecting…';
 for(let n=0;n<90;n++){
  const s=await request(retry&&n===0?'/retry':'/sensors');
  if(s.error){await scan(s.error);return}
  for(const role of ['indoor','outdoor'])$(role).textContent=s.sensors[role]?'Connected':s.busy?'Connecting…':'Waiting';
  if(!s.busy){
   const ready=s.sensors.indoor&&s.sensors.outdoor;
   $('progress').textContent=ready?'Both sensors are reporting.':'Check power and move the missing sensor closer, then retry.';
   $('done').hidden=!ready;$('retry').hidden=ready;$('change').hidden=false;
   return;
  }
  await new Promise(resolve=>setTimeout(resolve,1500));
 }
 $('progress').textContent='Setup is taking longer than expected.';
 $('retry').hidden=$('change').hidden=false;
}
$('retry').onclick=()=>sensors(true);
async function finish(){
 if(busy)return;
 const result=await request('/finish');
 if(result.done)dashboard();else await scan(result.error);
}
function dashboard(){location.replace('http://127.0.0.1:8732/')}
$('join').onclick=join;
secret.onkeydown=e=>{if(e.key==='Enter')join()};
$('scan').onclick=$('back').onclick=$('change').onclick=()=>scan();
$('skip').onclick=dashboard;
$('current').onclick=$('done').onclick=finish;
window.addEventListener('pagehide',clearSecret);
let resetToken,code='',typed='';
function inputDigit(key){
 if(busy)return;
 typed=key==='Clear'?'':(typed+key).slice(0,4);
 $('digits').textContent=typed.padEnd(4,'_');
 $('erase').disabled=typed!==code;
}
for(const key of [...'1234567890','Clear']){
 const button=document.createElement('button');
 button.textContent=key;button.onclick=()=>inputDigit(key);
 $('pad').append(button);
}
$('cancelReset').onclick=dashboard;
$('reviewReset').onclick=async()=>{
 if(busy)return;
 const r=await request('/reset/prepare');
 if(!r.token){$('resetStatus').textContent=r.error||'Reset unavailable.';return}
 resetToken=r.token;code=r.code;inputDigit('Clear');
 $('challenge').textContent=code;
 $('resetStatus').textContent='Code expires in two minutes.';
 $('reviewReset').hidden=true;
 $('resetCode').hidden=$('erase').hidden=false;
 $('erase').scrollIntoView({block:'nearest'});
};
async function watchReset(r){
 $('resetCode').hidden=$('erase').hidden=$('cancelReset').hidden=$('reviewReset').hidden=true;
 while(r.busy){
  $('resetStatus').textContent=(r.message||'Starting reset')+'… Keep power connected.';
  await new Promise(resolve=>setTimeout(resolve,1200));
  r=await request('/reset/status');
 }
 $('resetStatus').textContent=r.error||r.message||'Check reset status.';
 $('cancelReset').hidden=$('reviewReset').hidden=false;
}
$('erase').onclick=async()=>{
 if(busy||!resetToken||typed!==code)return;
 const token=resetToken;resetToken=null;
 await watchReset(await request('/reset/confirm',{token,code:typed}));
};
if(location.pathname==='/reset'){
 page('resetPanel');
 request('/reset/status').then(r=>{if(r.busy)watchReset(r)});
}else scan();
