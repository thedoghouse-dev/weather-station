import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
import {copyFileSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {files} from './updates.mjs';

// Real launcher, worker, HTTP routes and files. Only upstream requests are simulated.
test('Standard installs an approved build, persists it and rolls back a failed candidate',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'stable-'));
 const app=join(dir,'app'),root=join(dir,'releases'),mock=join(dir,'mock.mjs');
 mkdirSync(root);
 for(const name of [...files,'launcher.mjs']){
  mkdirSync(dirname(join(app,name)),{recursive:true});
  copyFileSync(join(import.meta.dirname,name),join(app,name));
 }
 writeFileSync(join(app,'build.json'),JSON.stringify({revision:'a'.repeat(40),version:'1.0.1'}));
 writeFileSync(mock,`
 import {readFileSync} from 'node:fs';
 import {createHash} from 'node:crypto';
 import {join} from 'node:path';
 import {files} from './app/updates.mjs';
 let checks=0,downloads=0;
 const a='a'.repeat(40),b='b'.repeat(40),c='c'.repeat(40);
 const data=(name,bad)=>bad&&name==='server.mjs'?Buffer.from('process.exit(1)'):readFileSync(join(import.meta.dirname,'app',name));
 globalThis.fetch=async input=>{
  const url=String(input);
  if(url.includes('/matching-refs/')&&process.env.STATION_REVISION===a&&++checks===2)return new Response(null,{status:429});
  if(url.endsWith('/public/app.js')&&process.env.STATION_REVISION===a&&++downloads===1)return new Response('damaged');
  if(url.endsWith('/public/app.js')&&downloads===2)return new Response(null,{status:503});
  if(url.includes('/matching-refs/'))return Response.json([a,b,c].flatMap((sha,i)=>['','-stable'].map(s=>({
   ref:'refs/tags/v1.0.'+(i+1)+s,object:{type:'commit',sha}
  }))).filter(x=>x.object.sha!==c||process.env.STATION_REVISION===b));
  if(url.endsWith('/commits/main'))return Response.json({sha:c});
  if(url.includes('/compare/'))return Response.json({base_commit:{sha:url.split('/').pop().slice(0,40)},status:'ahead',ahead_by:1});
  if(url.includes('/git/trees/'))return Response.json({tree:files.map(name=>{
   const buf=data(name,url.includes(c));
   return {mode:'100644',path:'MountainLodge/'+name,size:buf.length,
    sha:createHash('sha1').update('blob '+buf.length+String.fromCharCode(0)).update(buf).digest('hex')};
  })});
  if(url.includes('raw.githubusercontent.com'))return new Response(data(url.split('/MountainLodge/')[1],url.includes(c)));
  throw Error('offline');
 };
 `);
 const socket=createServer().listen(0,'127.0.0.1');
 await once(socket,'listening');
 const port=socket.address().port;
 socket.close();
 const origin='http://127.0.0.1:'+port;
 const child=spawn(process.execPath,['--import',pathToFileURL(mock).href,join(app,'launcher.mjs')],{
  cwd:app,env:{...process.env,STATION_HOST:'127.0.0.1',STATION_BIND:'127.0.0.1',STATION_PORT:String(port),
   STATION_EDITION:'standard',STATION_CHANNEL:'stable',STATION_RELEASES:root,
   INDOOR_FILE:join(dir,'in.jsonl'),OUTDOOR_FILE:join(dir,'out.jsonl')},stdio:['ignore','ignore','inherit','ipc']});
 t.after(async()=>{
  if(child.exitCode===null&&child.signalCode===null){
   const done=once(child,'exit');
   child.disconnect();
   await done;
  }
  rmSync(dir,{recursive:true,force:true,maxRetries:5});
 });
 async function until(ok){
  for(let i=0;i<120;i++){
   const w=await fetch(origin+'/api/weather').then(r=>r.json()).catch(()=>null);
   if(w&&ok(w))return w;
   await wait(100);
  }
  assert.fail('Timed out waiting for dashboard');
 }
 const install=async(target,from=origin)=>(await fetch(origin+'/api/install',{method:'POST',headers:{Origin:from,'X-Station-Install':target}})).status;
 const w=await until(w=>w.update);
 assert.equal(w.updateInfo.channel,'stable');
 assert.equal(w.canInstall,true);
 assert.equal(await install(w.update.target,'https://other.invalid'),403);
 const post=()=>fetch(origin+'/api/install',{method:'POST',headers:{Origin:origin,'X-Station-Install':w.update.target}});
 const limited=await post();
 assert.equal(limited.status,502);
 assert.equal((await limited.json()).reason,'limited');
 const damaged=await post();
 assert.equal(damaged.status,502);
 assert.equal((await damaged.json()).reason,'integrity');
 assert.equal((await until(w=>w.update)).updateInfo.version,'1.0.1');
 assert.equal(await install(w.update.target),202);
 const next=await until(w=>w.updateInfo.version==='1.0.2'&&w.update);
 await wait(800);
 const active=()=>JSON.parse(readFileSync(join(root,'active.json'))).version;
 assert.equal(active(),'b'.repeat(40));
 assert.equal(await install(next.update.target),202);
 const restored=await until(w=>w.failedUpdate===next.update.target);
 assert.equal(restored.updateInfo.version,'1.0.2');
 assert.equal(active(),'b'.repeat(40));
 const events=readFileSync(join(root,'update-events.jsonl'),'utf8').trim().split('\n').map(row=>JSON.parse(row));
 assert.ok(events.some(e=>e.event==='file-failed'&&e.file==='public/app.js'&&e.code==='integrity'));
 assert.ok(events.some(e=>e.event==='recovered'&&e.file==='public/app.js'&&e.attempt===2));
 assert.ok(events.some(e=>e.event==='rollback'&&e.target==='c'.repeat(40)));
});
