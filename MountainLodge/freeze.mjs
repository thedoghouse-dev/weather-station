// Use the first cold sample and the next warm sample to bracket each event.
// The ESP32 timer also catches thaws that happened between uploads.
export function freezeEvents(samples,counters,now,connected){
 const minute=60000,gap=3*minute;
 const result=[];
 let event=null,index=0,previous=null,previousTemp=null,recovered=false;
 function finish(reason,end){
  if(!event)return;
  event.reason=reason;
  event.end=end??event.last;
  const elapsed=(event.end-event.start)/minute;
  event.minutes=reason==='active'&&!recovered&&event.count!=null?event.count:
    Math.max(event.count??0,reason==='ended'?Math.floor(event.end/minute)-Math.floor(event.start/minute):Math.floor(elapsed));
  result.push(event);
  event=null;
  recovered=false;
 }
 for(const [t,temp] of samples){
  if(t<now-30*86400000||t>now)continue;
  while(index<counters.length&&counters[index][0]<t-5000)index++;
  const counter=counters[index];
  const count=counter&&Math.abs(counter[0]-t)<=5000?counter[1]:null;
  const missing=previous==null||t-previous>gap;
  const cold=temp<32||(temp===32&&count>0);
  // A continuing timer can confirm the same freeze across a Wi-Fi outage.
  const continued=cold&&event&&count!=null&&t-count*minute<=event.last;
  if(missing&&!continued)finish('gap');
  if(cold){
   const reset=event&&count!=null&&event.count!=null&&count<event.count;
   // A reboot or read error clears the board timer. Within normal coverage,
   // count from the original start if both readings are well below freezing.
   // Near 32 F the board may have caught a brief thaw between samples.
   if(reset){
    if(!missing&&previousTemp<=30&&temp<=30)recovered=true;
    else finish('gap');
   }
   if(!event){
    const elapsed=(count??0)*minute;
    event={start:t-elapsed,partial:missing&&count==null,low:temp};
   }else if(event.partial&&continued){
    event.start=t-count*minute;
    event.partial=false;
   }
   event.low=Math.min(event.low,temp);
   event.count=count;
   event.last=t;
  }else finish('ended',t);
  previous=t;
  previousTemp=temp;
 }
 if(event)finish(connected&&now-event.last<gap?'active':'gap');
 return result.reverse();
}

export function summarize(samples,counters,now,connected){
 const events=freezeEvents(samples,counters,now,connected);
 const coverage={};
 for(const days of [1,7,30]){
  const cutoff=now-days*86400000;
  let first=null,last=null,gaps=0;
  for(const [t] of samples){
   if(t<cutoff||t>now)continue;
   if(first===null)first=t;
   if(last!==null&&t-last>180000)gaps++;
   last=t;
  }
  coverage[days]={first,last,gaps};
 }
 return {events,coverage};
}
