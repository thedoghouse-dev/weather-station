import test from 'node:test';
import assert from 'node:assert/strict';
import {updateChecker} from './updates.mjs';

test('only a newer main branch triggers a notice, retained through outages',async()=>{
  const installed='a'.repeat(40);
  let result;
  const checker=updateChecker(installed,async()=>{
    if(!result)throw Error('offline');
    return {ok:true,json:async()=>({base_commit:{sha:installed},...result})};
  });
  await checker.check();
  assert.equal(checker.notice,null);
  result={status:'ahead',ahead_by:2};
  await checker.check();
  assert.deepEqual(checker.notice,{installed,ahead:2});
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
