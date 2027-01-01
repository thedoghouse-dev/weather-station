'use strict';
const statusLine=document.querySelector('#status');
const network=document.querySelector('#network');
const start=performance.now();
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));

async function startDashboard(){
 for(;;){
  let state='waiting';
  try{
   const response=await fetch('/startup-status',{cache:'no-store',signal:AbortSignal.timeout(13500)});
   if(response.ok)state=await response.text();
  }catch{/* The local service may still be starting. */}
  const elapsed=performance.now()-start;
  if(state==='setup'||(state==='wifi'&&elapsed>=12000)){
   location.replace('/network');
   return;
  }
  if(state==='ready'){
   statusLine.textContent='Opening dashboard';
   await pause(Math.max(0,1800-elapsed));
   location.replace('http://127.0.0.1:8732/');
   return;
  }
  const message=state==='wifi'?'Connecting to Wi-Fi':elapsed>20000?'Waiting for the dashboard':'Starting dashboard';
  if(statusLine.textContent!==message)statusLine.textContent=message;
  network.hidden=elapsed<15000;
  await pause(elapsed>20000?2500:800);
 }
}
startDashboard();
