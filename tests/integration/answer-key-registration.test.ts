import {test} from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {assessmentFixture,fixture} from '../fixtures/assessment.js';

test('concurrent first answer-key registrations compare against the retained key',async t=>{
 const {base,pool}=await assessmentFixture(t,[fixture(1,'shift-1',['A','A','A','A'])]);
 const questions=(answer:string)=>Array.from({length:4},()=>({accepted:[answer],dropped:false}));
 const content=(answer:string)=>({'shift-1':questions(answer),'shift-2':questions('C')});
 type Registration={version:number;content:ReturnType<typeof content>;reason:string};
 async function register(body:Registration){
  const response=await fetch(`${base}/keys`,{
   method:'POST',headers:{authorization:`Bearer ${process.env.ADMIN_TOKEN||'local-admin'}`,'content-type':'application/json'},
   body:JSON.stringify(body),signal:AbortSignal.timeout(10000)
  });
  return {status:response.status,body:await response.json()};
 }
 async function race(first:Registration,second:Registration){
  const barrier=await pool.connect();
  let pending:Promise<PromiseSettledResult<Awaited<ReturnType<typeof register>>>[]>;
  try{
   await barrier.query('BEGIN');
   try{
    await barrier.query('LOCK TABLE answer_keys IN SHARE MODE');
    pending=Promise.allSettled([register(first),register(second)]);
    // Both requests must reach INSERT before either may write a row.
    const deadline=Date.now()+5000;
    for(;;){
     const {waiting}=(await pool.query(`SELECT count(*)::int AS waiting FROM pg_locks
      WHERE relation='answer_keys'::regclass AND mode='RowExclusiveLock' AND NOT granted`)).rows[0];
     if(waiting===2)break;
     assert.ok(Date.now()<deadline,'Both registrations must be waiting to insert');
     await delay(10);
    }
   }finally{await barrier.query('ROLLBACK');}
  }finally{barrier.release();}
  return (await pending).map(response=>{
   if(response.status==='rejected')throw response.reason;
   return response.value;
  });
 }

 const original={version:1,content:content('A'),reason:'Initial registration'};
 const reordered={...original,content:{'shift-2':original.content['shift-2'],'shift-1':original.content['shift-1']}};
 const duplicateResponses=await race(original,reordered);
 assert.deepEqual(duplicateResponses,[{status:201,body:{version:1}},{status:201,body:{version:1}}]);
 assert.equal((await register({...original,reason:'Retry'})).status,201);

 const submissions=[{...original,version:2},{version:2,content:content('B'),reason:'Conflicting registration'}];
 const conflictResponses=await race(submissions[0],submissions[1]);
 assert.deepEqual(conflictResponses.map(r=>r.status).sort(),[201,409]);
 assert.match(conflictResponses.find(r=>r.status===409)!.body.error,/Immutable key conflict/);
 const winner=submissions[conflictResponses.findIndex(r=>r.status===201)];
 const retained=(await pool.query('SELECT version,content,reason FROM answer_keys ORDER BY version')).rows;
 assert.deepEqual(retained,[original,winner]);
});
