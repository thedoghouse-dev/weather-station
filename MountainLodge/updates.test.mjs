import test from 'node:test';
import assert from 'node:assert/strict';
import {files,updateChecker} from './updates.mjs';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const tag=(version,sha)=>({ref:'refs/tags/v'+version,object:{type:'commit',sha}});

test('About lists each dashboard release in descending numerical order',()=>{
  const html=readFileSync(new URL('./public/index.html',import.meta.url),'utf8');
  const versions=Array.from(html.matchAll(/<li><b>1\.0\.(\d+)<\/b>/g),m=>Number(m[1]));
  assert.ok(versions.length>0);
  assert.deepEqual(versions,[...new Set(versions)].sort((a,b)=>b-a));
});

test('preview includes added release notes and plain commit titles for the exact target',async()=>{
  const installed='a'.repeat(40),target='b'.repeat(40);
  const result={status:'ahead',ahead_by:2,base_commit:{sha:installed},
    commits:[{commit:{message:'First\nbody'}},{commit:{message:'Second'}}],
    files:[{filename:'MountainLodge/public/index.html',patch:[
      '+   <li><b>1.0.9</b> Newest</li>',
      '+   <li><b>1.0.8</b> Earlier</li>',
      '    <li><b>1.0.7</b> Installed</li>',
      '+   <li><b>1.0.6</b> <img></li>'
    ].join('\n')}]};
  const checker=updateChecker(installed,async url=>{
    if(url.endsWith('/commits/main'))return Response.json({sha:target});
    if(url.includes('matching-refs'))return Response.json([tag('1.0.9',target)]);
    if(!url.endsWith('/compare/'+installed+'...'+target))throw Error('wrong comparison');
    return Response.json(result);
  });
  await checker.check();
  assert.deepEqual(checker.notice.notes,[{version:'1.0.9',text:'Newest'},{version:'1.0.8',text:'Earlier'}]);
  delete result.files;
  await checker.check();
  assert.equal(checker.notice.notes,undefined);
  assert.deepEqual(checker.notice.summaries,['Second','First']);
});

test('only a newer release triggers a notice, retained through outages',async()=>{
  const installed='a'.repeat(40);
  let result;
  const target='b'.repeat(40);
  const checker=updateChecker(installed,async url=>{
    if(!result)throw Error('offline');
    if(url.includes('matching-refs'))return Response.json([tag('1.0.1',target)]);
    if(url.endsWith('/commits/main'))return {ok:true,json:async()=>({sha:target})};
    return {ok:true,json:async()=>({base_commit:{sha:installed},...result})};
  });
  await checker.check();
  assert.equal(checker.notice,null);
  result={status:'ahead',ahead_by:2};
  await checker.check();
  assert.deepEqual(checker.notice,{installed,target,ahead:2});
  result=null;
  await checker.check();
  assert.equal(checker.notice.ahead,2);
  for(const status of ['identical','behind','diverged']){
    result={status,ahead_by:status==='diverged'?1:0};
    await checker.check();
    assert.equal(checker.notice,null);
  }
});

test('unknown installs do not contact GitHub',async()=>{
  let calls=0;
  await updateChecker(null,()=>calls++).check();
  assert.equal(calls,0);
});

test('manual checks refresh the result, share requests and report failures',async()=>{
  const installed='a'.repeat(40);
  let calls=0;
  const checker=updateChecker(installed,async url=>{
    calls++;
    return {ok:calls===1,json:async()=>[tag('1.0.0',installed)]};
  });
  await checker.check();
  assert.equal(checker.info.status,'current');
  const time=checker.info.lastChecked;
  assert.ok(time);
  await Promise.all([checker.check(true),checker.check(true)]);
  await checker.check(true);
  assert.equal(calls,2);
  assert.equal(checker.info.reason,'denied');
  assert.equal(checker.info.lastChecked,time);
  assert.equal(checker.info.version,'1.0.0');
  assert.equal(checker.info.status,'offline');
});

test('wait for a published tag even with several commits, and cache for offline restart',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'station-version-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,'version.json');
  const installed='a'.repeat(40),target='b'.repeat(40);
  const tags=[tag('1.0.9',installed)];
  const checker=updateChecker(installed,async url=>{
    if(url.endsWith('commits/main'))return Response.json({sha:target});
    if(url.includes('matching-refs'))return Response.json(tags);
    return Response.json({status:'ahead',ahead_by:4,base_commit:{sha:installed}});
  },file);
  await checker.check();
  assert.equal(checker.info.version,'1.0.9');
  assert.equal(checker.notice,null);
  assert.equal(checker.info.availableVersion,null);
  tags.push(tag('1.0.10',target));
  await checker.check();
  assert.equal(checker.info.availableVersion,'1.0.10');
  assert.equal(updateChecker(installed,fetch,file).info.version,'1.0.9');
  assert.equal(updateChecker(target,fetch,file).info.version,null);
});

test('workflow triggers exactly match the files the dashboard can install',()=>{
  const workflow=readFileSync(new URL('../.github/workflows/version.yml',import.meta.url),'utf8');
  const paths=workflow.match(/^    paths:\r?\n((?:      - .+\r?\n)+)/m)[1].trimEnd().split(/\r?\n/).map(line=>line.slice(8));
  assert.deepEqual(paths.sort(),files.map(name=>'MountainLodge/'+name).sort());
  const triggers=changed=>changed.some(name=>paths.includes(name));
  assert.equal(triggers(['TASKS.md','AGENTS.md','MountainLodge/README.md']),false);
  assert.equal(triggers(['README.md','MountainLodge/public/app.js']),true);
});

test('documentation after a release leaves the tagged target intact and off-main tags cannot install',async()=>{
  const installed='a'.repeat(40),target='b'.repeat(40),head='c'.repeat(40);
  let onMain=true;
  const request=async url=>{
    if(url.includes('matching-refs'))return Response.json([tag('1.0.10',target),tag('1.0.9',installed)]);
    if(url.endsWith('/commits/main'))return Response.json({sha:head});
    if(url.endsWith('/compare/'+target+'...'+head))return Response.json({
      base_commit:{sha:target},status:onMain?'ahead':'diverged',ahead_by:1});
    if(url.endsWith('/compare/'+installed+'...'+target))return Response.json({
      base_commit:{sha:installed},status:'ahead',ahead_by:1});
    throw Error('Unexpected request');
  };
  const current=updateChecker(target,request);
  await current.check();
  assert.equal(current.info.status,'current');
  assert.equal(current.notice,null);
  const older=updateChecker(installed,request);
  await older.check();
  assert.equal(older.notice.target,target);
  assert.equal(older.info.availableVersion,'1.0.10');
  onMain=false;
  assert.equal(await older.prepare(target),null);
  assert.equal(older.info.status,'different');
});

test('Stable requires both tags at one revision and rechecks approval before staging',async()=>{
  const base='a'.repeat(40),approved='b'.repeat(40),preview='c'.repeat(40);
  const refs=[tag('1.0.9',base),tag('1.0.10',approved),tag('1.0.11',preview),
    tag('1.0.11-stable',approved),tag('1.0.12-stable',preview)];
  const request=async url=>{
    if(url.includes('matching-refs'))return Response.json(refs);
    if(url.endsWith('/commits/main'))return Response.json({sha:preview});
    assert.ok(url.includes('/compare/'));
    return Response.json({status:'ahead',ahead_by:1,base_commit:{sha:url.split('/').pop().split('...')[0]}});
  };
  const stable=updateChecker(base,request,null,'1.0.9');
  const special=updateChecker(base,request);
  await stable.check();
  assert.equal(stable.info.status,'current');
  assert.equal(stable.notice,null);
  refs.push(tag('1.0.10-stable',approved));
  await Promise.all([special.check(),stable.check()]);
  assert.equal(special.notice.target,preview);
  assert.equal(stable.notice.target,approved);
  assert.equal(stable.info.availableVersion,'1.0.10');
  assert.equal(await stable.prepare(preview),null);
  refs.pop();
  assert.equal(await stable.prepare(approved),null);
  assert.equal(stable.notice,null);
  refs.push(tag('1.0.9-stable',base));
  const newer=updateChecker(approved,request,null,'1.0.10');
  await newer.check();
  assert.equal(newer.info.status,'current');
  assert.equal(newer.notice,null);
});

test('Transient check failures retry twice, share one check and record recovery',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'update-retry-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const logFile=join(dir,'events.jsonl'),base='a'.repeat(40),waits=[];
 let calls=0;
 const checker=updateChecker(base,async()=>{
  calls++;
  if(calls===1)throw Object.assign(Error('private error text'),{cause:{code:'EAI_AGAIN'}});
  if(calls===2)return {ok:true,json:async()=>{throw new DOMException('secret','TimeoutError')}};
  return Response.json([tag('1.0.1',base),tag('1.0.1-stable',base)]);
 },null,'1.0.1',{logFile,sleep:async ms=>waits.push(ms)});
 await Promise.all([checker.check(),checker.check(true)]);
 assert.deepEqual(waits,[1000,2000]);
 assert.equal(calls,3);
 assert.equal(checker.info.status,'current');
 assert.equal(checker.info.error,undefined);
 const saved=readFileSync(logFile,'utf8');
 assert.doesNotMatch(saved,/private|secret|https:/);
 const events=saved.trim().split('\n').map(row=>JSON.parse(row));
 assert.deepEqual(events.filter(e=>e.event==='retry').map(e=>e.code),['dns','timeout']);
 assert.ok(events.some(e=>e.event==='recovered'&&e.attempt===3));
 updateChecker(base,fetch,null,'1.0.1',{logFile});
 assert.ok(readFileSync(logFile,'utf8').startsWith(saved));
 writeFileSync(logFile,'x'.repeat(65536));
 updateChecker(base,fetch,null,'1.0.1',{logFile});
 assert.equal(readFileSync(logFile+'.1','utf8').length,65536);
 assert.equal(JSON.parse(readFileSync(logFile,'utf8')).event,'worker-start');
});

test('Manual retry after exhausted verification needs no restart and cannot install a changed target',async()=>{
 const base='a'.repeat(40),target='b'.repeat(40);
 let mode='available',failed=0;
 const request=async url=>{
  if(mode==='down'){
   failed++;
   return new Response(null,{status:503});
  }
  if(url.includes('matching-refs'))return Response.json(mode==='changed'?[tag('1.0.1',base)]:[tag('1.0.2',target)]);
  if(url.endsWith('/commits/main'))return Response.json({sha:target});
  return Response.json({status:'ahead',ahead_by:1,base_commit:{sha:base}});
 };
 const checker=updateChecker(base,request,null,null,{sleep:async()=>{}});
 await checker.check(true);
 mode='down';
 await assert.rejects(checker.prepare(target),{code:'service'});
 assert.equal(failed,3);
 assert.equal(checker.notice.target,target);
 assert.match(checker.info.error,/temporarily unavailable/);
 mode='available';
 await checker.check(true);
 assert.equal(checker.info.status,'available');
 assert.equal(checker.info.error,undefined);
 mode='changed';
 assert.equal(await checker.prepare(target),null);
 assert.equal(checker.notice,null);
});

test('Rate limits, malformed metadata, denied requests and certificate errors fail without retry',async()=>{
 for(const [reason,respond] of [
  ['limited',()=>new Response(null,{status:429})],
  ['limited',()=>new Response(null,{status:403,headers:{'x-ratelimit-remaining':'0'}})],
  ['denied',()=>new Response(null,{status:403})],
  ['missing',()=>new Response(null,{status:404})],
  ['invalid',()=>Response.json({})],
  ['tls',()=>{throw Object.assign(Error('secret'),{cause:{code:'CERT_HAS_EXPIRED'}})}]
 ]){
  let calls=0;
  const checker=updateChecker('a'.repeat(40),async()=>{calls++;return respond()},null,'1.0.1',{sleep:async()=>{}});
  await checker.check();
  assert.equal(calls,1);
  assert.equal(checker.info.reason,reason);
  assert.doesNotMatch(checker.info.error,/secret/);
 }
});
