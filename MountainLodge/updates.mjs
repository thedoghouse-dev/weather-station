import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdir,mkdtemp,writeFile} from 'node:fs/promises';
import {join} from 'node:path';

const sha=/^[a-f0-9]{40}$/;
const repository='thedoghouse-dev/weather-station';
const api='https://api.github.com/repos/'+repository;
async function github(request,url){
  const response=await request(url,{
    signal:AbortSignal.timeout(10000),redirect:'error',headers:{'User-Agent':'MountainLodge-WeatherStation'}
  });
  if(!response.ok)throw Error('GitHub request failed: '+response.status);
  return response;
}

async function available(installed,request){
  const {sha:target}=await (await github(request,api+'/commits/main')).json();
  if(!sha.test(target))throw Error('Invalid revision');
  if(installed===target)return null;
  const result=await (await github(request,api+'/compare/'+installed+'...'+target+'?per_page=1')).json();
  if(result.base_commit?.sha!==installed||!Number.isSafeInteger(result.ahead_by))throw Error('Invalid comparison');
  return result.status==='ahead'&&result.ahead_by>0?{installed,target,ahead:result.ahead_by}:null;
}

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
  let notice=null,busy=false;
  async function check(){
    if(!sha.test(installed))return;
    try{
      notice=await available(installed,request);
    }catch{/* Keep the last verified result while offline. */}
  }
  async function prepare(target,root){
    if(busy||!notice||notice.target!==target)return null;
    busy=true;
    try{
      notice=await available(installed,request);
      if(notice?.target!==target){busy=false;return null}
      return await stage(target,root,request);
    }catch(error){busy=false;throw error}
  }
  return {check,prepare,get notice(){return notice}};
}

// Only application files can change. The launcher, deployment and logs stay separate.
const files=['server.mjs','updates.mjs','station.mjs','freeze.mjs',
  'public/app.js','public/style.css','public/index.html','public/range.png'];
async function stage(target,root,request){
  const {tree}=await (await github(request,api+'/git/trees/'+target+'?recursive=1')).json();
  const dir=await mkdtemp(join(root,target+'-'));
  await mkdir(join(dir,'public'));
  await Promise.all(files.map(async name=>{
    const path='MountainLodge/'+name;
    const entry=tree.find(item=>item.path===path);
    if(entry?.mode!=='100644'||entry.size<1||entry.size>8*1024*1024)throw Error('Invalid file: '+name);
    const response=await github(request,'https://raw.githubusercontent.com/'+repository+'/'+target+'/'+path);
    const data=Buffer.from(await response.arrayBuffer());
    const digest=createHash('sha1').update('blob '+data.length+'\0').update(data).digest('hex');
    if(digest!==entry.sha)throw Error('File verification failed: '+name);
    await writeFile(join(dir,name),data,{flag:'wx'});
    if(/\.m?js$/.test(name))execFileSync(process.execPath,['--check',join(dir,name)],{timeout:5000});
  }));
  return dir;
}
