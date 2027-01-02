import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdir,mkdtemp,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {appendFileSync,readFileSync,renameSync,statSync,writeFileSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';

const sha=/^[a-f0-9]{40}$/;
const repository='thedoghouse-dev/weather-station';
const api='https://api.github.com/repos/'+repository;
const messages={
  timeout:'The update service took too long to respond. Check your connection and retry.',
  network:'Could not reach the update service. Check Wi-Fi and retry.',
  dns:'Could not find the update service. Check your internet connection and retry.',
  tls:'Could not confirm the secure connection. Check the hub clock and network.',
  service:'The update service is temporarily unavailable. Try again in a few minutes.',
  limited:'GitHub is limiting update requests. Wait before trying again.',
  denied:'The update service denied access. Try again later.',
  missing:'A release file or revision is unavailable. Check for updates again.',
  invalid:'The release information could not be verified. Check again later.',
  integrity:'A downloaded file failed verification. The update was blocked.',
  storage:'The hub could not save the update. Check its storage and retry.',
  space:'The hub does not have enough free space to save the update.',
  unexpected:'The hub could not prepare this update. Try again later.'
};
class UpdateFailure extends Error{
  constructor(code,status){
    super(messages[code]);
    this.code=code;
    this.status=status;
  }
}

function failure(error,fallback){
  if(error instanceof UpdateFailure)return error;
  const code=error?.cause?.code||error?.code;
  if(error?.name==='TimeoutError'||['ETIMEDOUT','UND_ERR_CONNECT_TIMEOUT','UND_ERR_BODY_TIMEOUT','UND_ERR_HEADERS_TIMEOUT'].includes(code))return new UpdateFailure('timeout');
  if(['ENOTFOUND','EAI_AGAIN'].includes(code))return new UpdateFailure('dns');
  if(/CERT|TLS|SSL/.test(code))return new UpdateFailure('tls');
  if(['ENOSPC','EDQUOT'].includes(code))return new UpdateFailure('space');
  if(['EACCES','EPERM','EROFS','EIO','ENOENT'].includes(code))return new UpdateFailure('storage');
  if(error instanceof SyntaxError)return new UpdateFailure('invalid');
  return new UpdateFailure(fallback);
}

// Never persist raw exceptions, request URLs, headers, release notes or station data.
function recorder(file,installed){
  return (event,details={})=>{
    if(!file)return;
    try{
      if(statSync(file,{throwIfNoEntry:false})?.size>=65536)renameSync(file,file+'.1');
      const row={time:new Date().toISOString(),installed,event,...details};
      appendFileSync(file,JSON.stringify(row)+'\n',{mode:0o600});
    }catch{/* A log write must never prevent an update. */}
  };
}

function httpFailure(response){
  const status=response.status;
  const limited=status===429||status===403&&(response.headers?.get('x-ratelimit-remaining')==='0'||response.headers?.has('retry-after'));
  return new UpdateFailure(limited?'limited':status===408?'timeout':
    status>=500?'service':status===404?'missing':'denied',status);
}

// Only idempotent upstream reads are retried. A body timeout counts as a failed read.
const transient=new Set(['timeout','network','dns','service']);
function reader(request,record,operation,deadline,sleep){
  return async (url,step,file)=>{
    for(let attempt=1;;attempt++){
      try{
        deadline.throwIfAborted();
        const signal=AbortSignal.any([deadline,AbortSignal.timeout(10000)]);
        const response=await request(url,{signal,redirect:'error',headers:{'User-Agent':'MountainLodge-WeatherStation'}});
        if(!response.ok){
          void response.body?.cancel().catch(()=>{});
          throw httpFailure(response);
        }
        const result=file?Buffer.from(await response.arrayBuffer()):await response.json();
        if(attempt>1)record('recovered',{operation,step,file,attempt});
        return result;
      }catch(error){
        const problem=failure(deadline.aborted?deadline.reason:error,'network');
        const retry=!deadline.aborted&&attempt<3&&transient.has(problem.code);
        record(retry?'retry':'request-failed',{operation,step,file,attempt,code:problem.code,http:problem.status});
        if(!retry)throw problem;
        await sleep(attempt*1000);
      }
    }
  };
}


async function available(installed,target,read){
  if(installed===target)return null;
  // A documentation push can put main ahead of the newest release.
  const {sha:head}=await read(api+'/commits/main','main');
  if(!sha.test(head))throw Error('Invalid revision');
  if(head!==target){
    const ancestry=await read(api+'/compare/'+target+'...'+head,'ancestry');
    if(ancestry.base_commit?.sha!==target||ancestry.status!=='ahead')return false;
  }
  const result=await read(api+'/compare/'+installed+'...'+target,'comparison');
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

export function updateChecker(installed,request=fetch,cacheFile=null,stableVersion=null,
    {logFile,sleep=delay,failedUpdate}={}){
  const record=recorder(logFile,installed);
  if(sha.test(failedUpdate))record('rollback',{target:failedUpdate});
  else record('worker-start');
  let version=stableVersion;
  if(cacheFile&&!stableVersion){
    try{
      const saved=JSON.parse(readFileSync(cacheFile,'utf8'));
      if(saved.installed===installed&&/^1\.0\.\d+$/.test(saved.version))version=saved.version;
    }catch{/* A new installation has no saved version yet. */}
  }
  let notice=null,targetVersion=null,busy=false;
  let pending,lastChecked=0,lastAttempt=0,status=sha.test(installed)?'checking':'unknown';
  let lastFailure=null;
  async function run(read,operation){
    let problem=null;
    try{
      const refs=await read(api+'/git/matching-refs/tags/v1.0.','tags');
      if(!Array.isArray(refs))throw new UpdateFailure('invalid');
      const releases=versionMap(refs);
      if(!releases.size)throw new UpdateFailure('invalid');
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
      const result=await available(installed,target,read);
      notice=result||null;
      targetVersion=notice?versions.get(target):null;
      status=result===false?'different':notice?'available':'current';
      lastChecked=Date.now();
    }catch(error){
      // Keep a previous notice for display, but fail closed on installation.
      problem=failure(error,'invalid');
      status='offline';
    }finally{
      lastFailure=problem;
      record('check',{operation,status,code:problem?.code,available:targetVersion});
    }
  }
  function check(manual=false){
    if(pending)return pending;
    if(!sha.test(installed)||busy)return;
    const now=Date.now();
    if(manual&&now-lastAttempt<10000&&!transient.has(lastFailure?.code))return;
    if(manual)lastAttempt=now;
    const operation=manual?'manual':'automatic';
    const read=reader(request,record,operation,AbortSignal.timeout(40000),sleep);
    pending=run(read,operation).finally(()=>{pending=null});
    return pending;
  }
  async function prepare(target,root){
    if(busy||!notice||notice.target!==target)return null;
    busy=true;
    let dir;
    try{
      if(pending)await pending;
      record('install-request',{target});
      const read=reader(request,record,'install',AbortSignal.timeout(85000),sleep);
      await run(read,'install');
      if(lastFailure)throw lastFailure;
      if(notice?.target!==target){
        record('approval-changed',{target});
        busy=false;
        return null;
      }
      dir=await mkdtemp(join(root,target+'-'));
      await stage(target,dir,read,record);
      if(stableVersion)await writeFile(join(dir,'build.json'),
        JSON.stringify({revision:target,version:targetVersion}),{flag:'wx'});
      record('verified',{target});
      return dir;
    }catch(error){
      const problem=failure(error,'unexpected');
      record('install-failed',{target,code:problem.code,http:problem.status});
      if(dir)await rm(dir,{recursive:true,force:true}).catch(()=>record('cleanup-failed',{target}));
      busy=false;
      throw problem;
    }
  }
  return {check,prepare,get notice(){return notice},get info(){
    return {status,lastChecked,version,availableVersion:targetVersion,
      ...(lastFailure?{error:lastFailure.message,reason:lastFailure.code}:{})};
  }};
}

// Only application files can change. The launcher, deployment and logs stay separate.
export const files=['server.mjs','updates.mjs','station.mjs','freeze.mjs',
  'public/app.js','public/style.css','public/index.html','public/range.png'];
async function stage(target,dir,read,record){
  const {tree}=await read(api+'/git/trees/'+target+'?recursive=1','manifest');
  if(!Array.isArray(tree))throw new UpdateFailure('invalid');
  await mkdir(join(dir,'public'));
  // Wait for every writer before removing a failed staging directory.
  const results=await Promise.allSettled(files.map(async name=>{
    const path='MountainLodge/'+name;
    const entry=tree.find(item=>item.path===path);
    if(entry?.mode!=='100644'||!Number.isSafeInteger(entry.size)||entry.size<1||entry.size>8*1024*1024)
      throw new UpdateFailure('invalid');
    const data=await read('https://raw.githubusercontent.com/'+repository+'/'+target+'/'+path,'file',name);
    const digest=createHash('sha1').update('blob '+data.length+'\0').update(data).digest('hex');
    if(data.length!==entry.size||digest!==entry.sha)throw new UpdateFailure('integrity');
    await writeFile(join(dir,name),data,{flag:'wx'});
    if(/\.m?js$/.test(name)){
      try{execFileSync(process.execPath,['--check',join(dir,name)],{timeout:5000,stdio:'ignore'})}
      catch{throw new UpdateFailure('integrity')}
    }
  }));
  results.forEach((result,i)=>{
    if(result.status==='rejected')record('file-failed',{file:files[i],code:failure(result.reason,'unexpected').code});
  });
  const failed=results.find(result=>result.status==='rejected');
  if(failed)throw failed.reason;
}
