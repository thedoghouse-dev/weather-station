import {execFileSync} from 'node:child_process';

const sha=/^[a-f0-9]{40}$/;
const repository='thedoghouse-dev/weather-station';

export function installedRevision(){
  // git archive expands this when packaging the app for Docker.
  const embedded='$Format:%H$';
  if(sha.test(embedded))return embedded;
  if(sha.test(process.env.STATION_REVISION))return process.env.STATION_REVISION;
  try{
    const head=execFileSync('git',['rev-parse','HEAD'],{
      cwd:new URL('.',import.meta.url),encoding:'utf8',stdio:['ignore','pipe','ignore'],windowsHide:true
    }).trim();
    if(sha.test(head))return head;
  }catch{/* No Git metadata in a manually copied installation. */}
  return null;
}

export function updateChecker(installed,request=fetch){
  let notice=null;
  async function check(){
    if(!sha.test(installed))return;
    try{
      const response=await request('https://api.github.com/repos/'+repository+'/compare/'+installed+'...main?per_page=1',{
        signal:AbortSignal.timeout(10000),redirect:'error',headers:{'User-Agent':'MountainLodge-WeatherStation'}
      });
      if(!response.ok)return;
      const result=await response.json();
      if(result.base_commit?.sha!==installed||!Number.isSafeInteger(result.ahead_by))return;
      notice=result.status==='ahead'&&result.ahead_by>0?{installed,ahead:result.ahead_by}:null;
    }catch{/* Keep the last verified result while offline. */}
  }
  return {check,get notice(){return notice}};
}
