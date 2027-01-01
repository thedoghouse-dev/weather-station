import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {spawn} from 'node:child_process';
import {mkdtempSync,writeFileSync,readFileSync,existsSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as wait} from 'node:timers/promises';

for(const edition of ['standard','special'])test(edition+' clears only weather files for a matching single-run local ticket',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'weather-reset-'));
 const path=name=>join(dir,name);
 const erase=['devices.json','indoor-history.jsonl','outdoor-history.jsonl',
  'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee-history.jsonl','station-photos.sqlite','temperature-history.sqlite'];
 const keep=['pair.json','external-backup.jsonl','paired-hosts.json','dashboard-version.json'];
 if(edition==='special')keep.push('.special-controls');
 for(const file of [...erase,...keep])writeFileSync(path(file),file.endsWith('.json')?'{}':'');
 const worker=spawn(process.execPath,[fileURLToPath(new URL('./server.mjs',import.meta.url))],{
  env:{...process.env,STATION_EDITION:edition,STATION_FACTORY_RESET:edition==='standard'?'1':'0',STATION_PORT:'0',
   INDOOR_FILE:path(erase[1]),OUTDOOR_FILE:path(erase[2]),STATION_BIND:'127.0.0.1'}});
 const exit=once(worker,'exit');
 t.after(async()=>{worker.kill();await exit;rmSync(dir,{recursive:true,force:true})});
 await Promise.race([once(worker.stdout,'data'),exit]);
 const ticket=readFileSync(path('.reset-ticket'),'utf8');
 writeFileSync(path('.reset-request'),'invalid');
 await wait(700);
 assert.ok(erase.every(n=>existsSync(path(n))));
 writeFileSync(path('.reset-request'),ticket);
 const result=await Promise.race([exit,wait(4000,null,{ref:false})]);
 assert.equal(result?.[0],0);
 assert.equal(readFileSync(path('.reset-done'),'utf8'),ticket);
 assert.ok(erase.every(n=>!existsSync(path(n))));
 assert.ok(keep.every(n=>existsSync(path(n))));
});
