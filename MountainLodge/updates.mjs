import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdir,mkdtemp,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {readFileSync,writeFileSync} from 'node:fs';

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

async function available(installed,target,request){
  if(installed===target)return null;
  // A documentation push can put main ahead of the newest release.
  const {sha:head}=await (await github(request,api+'/commits/main')).json();
  if(!sha.test(head))throw Error('Invalid revision');
  if(head!==target){
    const ancestry=await (await github(request,api+'/compare/'+target+'...'+head)).json();
    if(ancestry.base_commit?.sha!==target||ancestry.status!=='ahead')return false;
  }
  const result=await (await github(request,api+'/compare/'+installed+'...'+target)).json();
  if(result.base_commit?.sha!==installed||!Number.isSafeInteger(result.ahead_by))throw Error('Invalid comparison');
  if(result.status==='identical')return null;
  if(result.status!=='ahead'||result.ahead_by<=0)return false;
  const notice={installed,target,ahead:result.ahead_by};
  // Read only added changelog lines from this exact comparison. Never ship remote HTML.
  const patch=result.files?.find(file=>file.filename==='MountainLodge/public/index.html')?.patch||'';
  const notes=[];
  for(const [,version,text] of patch.matchAll(/^\+[ \t]*<li><b>(1\.0\.\d+)<\/b> ([^<>\r\n]+)<\/li>\r?$/gm)){
    notes.push({version,text:text.slice(0,600)});
  }
  const summaries=(result.commits||[]).slice(-12).reverse()
    .map(row=>row.commit?.message?.split(/\r?\n/,1)[0].slice(0,240)).filter(Boolean);
  if(notes.length)notice.notes=notes.slice(0,12);
  if(summaries.length)notice.summaries=summaries;
  return notice;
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

export function versionMap(refs){
  const versions=new Map();
  for(const {ref,object} of refs){
    const match=/^refs\/tags\/v(1\.0\.(0|[1-9]\d*))$/.exec(ref);
    if(!match||object?.type!=='commit'||!sha.test(object.sha))continue;
    const old=versions.get(object.sha);
    if(!old||Number(match[2])>Number(old.split('.')[2]))versions.set(object.sha,match[1]);
  }
  return versions;
}

// Stable approvals are lightweight companion tags, never a substitute for a release.
function stableVersions(refs,versions){
  const approved=new Map();
  for(const {ref,object} of refs){
    if(object?.type!=='commit')continue;
    const label=versions.get(object.sha);
    if(label&&ref==='refs/tags/v'+label+'-stable')approved.set(object.sha,label);
  }
  return approved;
}

export function updateChecker(installed,request=fetch,cacheFile=null,stableVersion=null){
  let version=stableVersion;
  if(cacheFile&&!stableVersion){
    try{
      const saved=JSON.parse(readFileSync(cacheFile,'utf8'));
      if(saved.installed===installed&&/^1\.0\.\d+$/.test(saved.version))version=saved.version;
    }catch{/* A new installation has no saved version yet. */}
  }
  let notice=null,targetVersion=null,busy=false;
  let pending,lastChecked=0,lastAttempt=0,status=sha.test(installed)?'checking':'unknown';
  async function run(){
    try{
      const refs=await (await github(request,api+'/git/matching-refs/tags/v1.0.')).json();
      const releases=versionMap(refs);
      const versions=stableVersion?stableVersions(refs,releases):releases;
      let target;
      for(const [commit,label] of versions){
        if(!target||Number(label.slice(4))>Number(versions.get(target).slice(4)))target=commit;
      }
      if(stableVersion&&(!target||Number(versions.get(target).slice(4))<=Number(stableVersion.slice(4)))){
        // No approved upgrade. Never offer a downgrade or a retagged build.
        notice=targetVersion=null;
        status=target&&versions.get(target)===stableVersion&&target!==installed?'different':'current';
        lastChecked=Date.now();
        return;
      }
      if(!target)throw Error('No published dashboard version');
      if(!stableVersion&&versions.has(installed)&&version!==versions.get(installed)){
        version=versions.get(installed);
        try{if(cacheFile)writeFileSync(cacheFile,JSON.stringify({installed,version}))}catch{/* Cache is optional. */}
      }
      const result=await available(installed,target,request);
      notice=result||null;
      targetVersion=notice?versions.get(target):null;
      status=result===false?'different':notice?'available':'current';
      lastChecked=Date.now();
    }catch{status='offline'} // Keep the last verified notice while offline.
  }
  function check(manual=false){
    if(pending)return pending;
    if(!sha.test(installed)||busy)return;
    const now=Date.now();
    if(manual&&now-lastAttempt<10000)return;
    if(manual)lastAttempt=now;
    pending=run().finally(()=>{pending=null});
    return pending;
  }
  async function prepare(target,root){
    if(busy||!notice||notice.target!==target)return null;
    busy=true;
    try{
      if(pending)await pending;
      await run();
      if(status==='offline')throw Error('Cannot verify revision');
      if(notice?.target!==target){busy=false;return null}
      const dir=await stage(target,root,request);
      if(stableVersion)await writeFile(join(dir,'build.json'),
        JSON.stringify({revision:target,version:targetVersion}),{flag:'wx'});
      return dir;
    }catch(error){busy=false;throw error}
  }
  return {check,prepare,get notice(){return notice},get info(){
    return {status,lastChecked,version,availableVersion:targetVersion};
  }};
}

// Only application files can change. The launcher, deployment and logs stay separate.
export const files=['server.mjs','updates.mjs','station.mjs','freeze.mjs',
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
