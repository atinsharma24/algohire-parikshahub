import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomUUID,createHash} from 'node:crypto';
import {allocate,type Candidate,type Seat} from '../../src/domain.js';
import {allocateReference} from '../reference/allocation-v1.js';
import express from 'express';
import {pool,transaction} from '../../src/db.js';
import {admissions,allocationJob,allocationVerificationJob,observe} from '../../src/admissions.js';
import {claim,enqueue} from '../../src/jobs.js';
after(()=>pool.end());
// Only run against the fresh native harness, never an existing service database.
const isolated=process.env.ISOLATED_ALLOCATION_TEST==='1';
async function job(kind:string){await transaction(c=>enqueue(c,kind,randomUUID(),{},'allocation-test'));const j=await claim(kind);assert.ok(j);return j;}
test('empty eligible cohort never activates or closes allocation; later payment enables allocation and verification',{skip:!isolated},async()=>{
 const eligible=async()=>(await pool.query("SELECT count(*)::int n FROM candidates c LEFT JOIN payments p ON p.candidate_id=c.id WHERE p.state='paid' OR c.waived")).rows[0].n;
 const count=async(sql:string,args:unknown[]=[])=>(await pool.query(sql,args)).rows[0].n as number;
 const closedEvents=()=>count("SELECT count(*)::int n FROM outbox WHERE type IN ('SeatAllocated','AllocationClosed')");
 const paymentKey=`allocation-test:${randomUUID()}`,paymentEvent=randomUUID();
 // Fresh seeded harness: nobody has paid or been waived yet.
 assert.equal(await eligible(),0);assert.equal(await count('SELECT count(*)::int n FROM allocation_runs'),0);
 try{
  await pool.query("INSERT INTO payments VALUES('demo-1',$1,'pending',50000)",[paymentKey]);
  for(let attempt=0;attempt<2;attempt++){
   const empty=await job('allocate');await allocationJob(empty);
   assert.equal(await count('SELECT count(*)::int n FROM allocation_runs'),0);
   assert.equal(await count('SELECT count(*)::int n FROM allocations'),0);
   assert.equal(await closedEvents(),0);
   assert.equal((await pool.query('SELECT state FROM jobs WHERE id=$1',[empty.id])).rows[0].state,'done');
   const alerts=(await pool.query('SELECT reason FROM alerts WHERE job_id=$1',[empty.id])).rows;
   assert.equal(alerts.length,1);assert.match(alerts[0].reason,/no eligible candidates/);
  }
  assert.equal(await observe(paymentKey,'success','callback',paymentEvent),'paid');assert.equal(await eligible(),1);
  const first=await job('allocate');await allocationJob(first);
  assert.equal((await pool.query('SELECT state FROM jobs WHERE id=$1',[first.id])).rows[0].state,'done');
  const runs=(await pool.query('SELECT * FROM allocation_runs')).rows;assert.equal(runs.length,1);assert.equal(runs[0].status,'active');
  const pairs=(await pool.query('SELECT candidate_id,seat_id FROM allocations ORDER BY candidate_id')).rows;assert.equal(pairs.length,1);assert.equal(pairs[0].candidate_id,'demo-1');
  const closed=(await pool.query("SELECT payload FROM outbox WHERE type='AllocationClosed'")).rows;assert.equal(closed.length,1);
  assert.equal(closed[0].payload.data.allocationId,runs[0].id);assert.equal(closed[0].payload.data.expectedCount,1);
  const verify=await job('allocate-verify');await allocationVerificationJob(verify);
  const v=(await pool.query('SELECT v.matches,j.state FROM allocation_verifications v JOIN jobs j ON j.id=v.job_id WHERE v.job_id=$1',[verify.id])).rows[0];
  assert.equal(v.matches,true);assert.equal(v.state,'done');
  // Repeating against the same cohort is a deterministic no-op: same run, table, single close.
  const again=await job('allocate');await allocationJob(again);
  assert.equal((await pool.query('SELECT state FROM jobs WHERE id=$1',[again.id])).rows[0].state,'done');
  const repeated=(await pool.query('SELECT * FROM allocation_runs')).rows;assert.equal(repeated.length,1);
  assert.equal(repeated[0].id,runs[0].id);assert.equal(repeated[0].input_hash,runs[0].input_hash);assert.equal(repeated[0].output_hash,runs[0].output_hash);
  assert.deepEqual((await pool.query('SELECT candidate_id,seat_id FROM allocations ORDER BY candidate_id')).rows,pairs);
  assert.equal(await count("SELECT count(*)::int n FROM outbox WHERE type='AllocationClosed'"),1);
  console.log(JSON.stringify({emptyAllocationNotActivated:true,laterAllocationRun:runs[0].id}));
 }finally{
  // Reset only this fresh isolated harness fixture for the following tests.
  await pool.query('DELETE FROM allocation_verifications');await pool.query('DELETE FROM allocations');await pool.query('DELETE FROM allocation_runs');
  await pool.query("DELETE FROM outbox WHERE type IN ('SeatAllocated','AllocationClosed')");
  await pool.query("DELETE FROM outbox WHERE type='PaymentConfirmed' AND payload->>'traceId'=$1",[paymentEvent]);
  await pool.query('DELETE FROM payment_evidence WHERE provider_key=$1',[paymentKey]);
  await pool.query('DELETE FROM payments WHERE provider_key=$1',[paymentKey]);
 }
});
test('persisted v1 run remains v1 even when new v2 would produce another matching',{skip:!isolated},async()=>{
 const originalSeats=(await pool.query('SELECT * FROM seats ORDER BY id')).rows;
 await pool.query("UPDATE candidates SET waived=true WHERE id IN ('demo-1','demo-2','demo-3')");
 await pool.query("UPDATE candidates SET preferences='[\"north\",\"east\",\"west\"]' WHERE id='demo-3'");
 await pool.query("UPDATE seats SET district='unused',ground=false,scribe=false");
 await pool.query("UPDATE seats SET district='north' WHERE id IN ('seat-001','seat-002')");await pool.query("UPDATE seats SET district='south' WHERE id='seat-003'");
 const cs:Candidate[]=(await pool.query("SELECT * FROM candidates WHERE waived ORDER BY applied_at,id")).rows.map(c=>({id:c.id,appliedAt:c.applied_at.toISOString(),preferences:c.preferences,ground:c.ground,scribe:c.scribe}));
 const seats=(await pool.query('SELECT * FROM seats ORDER BY id')).rows as Seat[];
 const pairs=[...allocateReference(cs,seats)].map(([id,s])=>[id,s.id]);assert.notDeepEqual([...allocate(cs,seats)].map(([id,s])=>[id,s.id]),pairs);
 const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
 const run=randomUUID();await pool.query("INSERT INTO allocation_runs(id,input_hash,output_hash,policy) VALUES($1,$2,$3,'complete-canonical-augment-v1')",[run,hash({candidates:cs,seats}),hash(pairs)]);
 for(const [id,seat] of pairs)await pool.query('INSERT INTO allocations VALUES($1,$2)',[id,seat]);
 const verify=await job('allocate-verify');await allocationVerificationJob(verify);assert.equal((await pool.query('SELECT matches FROM allocation_verifications WHERE job_id=$1',[verify.id])).rows[0].matches,true);
 await allocationJob(await job('allocate'));assert.deepEqual((await pool.query('SELECT candidate_id,seat_id FROM allocations ORDER BY candidate_id')).rows.map(r=>[r.candidate_id,r.seat_id]),pairs);
 assert.equal((await pool.query('SELECT policy FROM allocation_runs WHERE id=$1',[run])).rows[0].policy,'complete-canonical-augment-v1');
 await pool.query('DELETE FROM allocation_verifications');await pool.query('DELETE FROM allocations');await pool.query('DELETE FROM allocation_runs');
 for(const seat of originalSeats)await pool.query('UPDATE seats SET district=$2,ground=$3,scribe=$4 WHERE id=$1',[seat.id,seat.district,seat.ground,seat.scribe]);
 await pool.query("UPDATE candidates SET waived=false,preferences='[\"north\",\"south\",\"east\"]' WHERE id IN ('demo-1','demo-2','demo-3')");
});
test('blocked scribe plan is staged once, job done; new capacity permits new input version',{skip:!isolated},async()=>{
 await pool.query("UPDATE candidates SET waived=true,scribe=true,preferences='[\"short\",\"short\",\"short\"]' WHERE id IN ('demo-1','demo-2')");
 await pool.query("UPDATE seats SET district='short',scribe=true WHERE id='seat-001'");
 const blockedJob=await job('allocate');await allocationJob(blockedJob);
 const blocked=(await pool.query('SELECT * FROM allocation_runs')).rows[0];assert.equal(blocked.status,'blocked');assert.equal(blocked.deficit.stats.unplaced,1);assert.equal(blocked.plan.assignments.length,1);
 assert.equal(blocked.deficit.certificates[0].buckets[0].district,'short');assert.equal(blocked.deficit.certificates[0].buckets[0].scribe,true);
 assert.equal((await pool.query('SELECT count(*)::int n FROM allocations')).rows[0].n,0);
 assert.equal((await pool.query("SELECT count(*)::int n FROM outbox WHERE type IN ('SeatAllocated','AllocationClosed')")).rows[0].n,0);
 assert.equal((await pool.query('SELECT state FROM jobs WHERE id=$1',[blockedJob.id])).rows[0].state,'done');
 assert.equal((await pool.query('SELECT count(*)::int n FROM alerts WHERE job_id=$1',[blockedJob.id])).rows[0].n,1);
 await allocationJob(await job('allocate'));assert.equal((await pool.query('SELECT count(*)::int n FROM allocation_runs')).rows[0].n,1);
 await pool.query("INSERT INTO seats VALUES('added-scribe','X','shift-1','short',false,true)");
 await allocationJob(await job('allocate'));
 const active=(await pool.query("SELECT * FROM allocation_runs WHERE status='active'")).rows[0];assert.ok(active);assert.notEqual(active.input_hash,blocked.input_hash);
 assert.equal((await pool.query('SELECT count(*)::int n FROM allocations')).rows[0].n,2);
 const verify=await job('allocate-verify');await allocationVerificationJob(verify);assert.equal((await pool.query('SELECT matches FROM allocation_verifications WHERE job_id=$1',[verify.id])).rows[0].matches,true);
 console.log(JSON.stringify({blockedPlan:true,blocked:blocked.deficit,newInputActive:true}));
 // Reset only this fresh isolated harness fixture before the baseline proof.
 await pool.query('DELETE FROM allocation_verifications');await pool.query('DELETE FROM allocations');await pool.query('DELETE FROM allocation_runs');
 await pool.query("DELETE FROM outbox WHERE type IN ('SeatAllocated','AllocationClosed')");await pool.query("DELETE FROM seats WHERE id='added-scribe'");
 await pool.query("UPDATE seats SET district='north',scribe=false WHERE id='seat-001'");
 await pool.query("UPDATE candidates SET waived=false,scribe=false,preferences='[\"north\",\"south\",\"east\"]' WHERE id IN ('demo-1','demo-2')");
});
test('live HTTP enqueue, deterministic recomputation and tampered table fail closed',{skip:!isolated},async()=>{
 await pool.query('UPDATE candidates SET waived=true');
 await allocationJob(await job('allocate'));
 const app=express();app.use(express.json());app.use((req,_res,next)=>{req.traceId='verify-http';next();});admissions(app);
 const worker=spawn(process.execPath,['--import','tsx','src/main.ts'],{env:{...process.env,MODE:'allocation-verify'},stdio:['ignore','pipe','pipe']});
 let workerErrors='';worker.stderr.on('data',d=>{workerErrors+=d;});
 const server=app.listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));
 try{
 const address=server.address() as {port:number};
 const enqueueVerify=async()=>{const r=await fetch(`http://127.0.0.1:${address.port}/allocate/verify`,{method:'POST',headers:{authorization:'Bearer local-admin','content-type':'application/json'},body:'{}'});assert.equal(r.status,202);const body=await r.json() as {jobId:string};assert.ok(body.jobId);const deadline=Date.now()+10000;while(!(await pool.query('SELECT 1 FROM allocation_verifications WHERE job_id=$1',[body.jobId])).rowCount){assert.ok(Date.now()<deadline,`verification worker timeout: ${workerErrors}`);assert.equal(worker.exitCode,null,workerErrors);await new Promise(r=>setTimeout(r,25));}return (await pool.query('SELECT v.*,j.state FROM allocation_verifications v JOIN jobs j ON j.id=v.job_id WHERE job_id=$1',[body.jobId])).rows[0];};
 const good=await enqueueVerify();assert.equal(good.matches,true);assert.equal(good.state,'done');assert.equal(good.recomputed_hash,good.stored_hash);assert.equal(good.reversed_hash,good.table_hash);
 // A unique, compatible spare slot changes the actual table without changing input.
 const original=(await pool.query("SELECT seat_id FROM allocations WHERE candidate_id='demo-1'")).rows[0].seat_id;
 await pool.query("UPDATE allocations SET seat_id='seat-013' WHERE candidate_id='demo-1'");
 const bad=await enqueueVerify();assert.equal(bad.matches,false);assert.equal(bad.state,'dead');assert.notEqual(bad.table_hash,bad.stored_hash);assert.equal((await pool.query('SELECT count(*)::int n FROM alerts WHERE job_id=$1',[bad.job_id])).rows[0].n,1);
 await pool.query("UPDATE allocations SET seat_id=$1 WHERE candidate_id='demo-1'",[original]);
 assert.equal((await enqueueVerify()).matches,true);
 await pool.query('UPDATE allocation_runs SET output_hash=$1 WHERE id=$2',['0'.repeat(64),good.run_id]);
 const badStoredHash=await enqueueVerify();assert.equal(badStoredHash.matches,false);assert.equal(badStoredHash.state,'dead');assert.equal(badStoredHash.recomputed_hash,badStoredHash.table_hash);
 await pool.query('UPDATE allocation_runs SET output_hash=$1 WHERE id=$2',[good.stored_hash,good.run_id]);
 await pool.query("UPDATE seats SET shift='changed-unused-slot' WHERE id='seat-018'");
 const changedInput=await enqueueVerify();assert.equal(changedInput.matches,false);assert.equal(changedInput.state,'dead');assert.notEqual(changedInput.input_hash,good.input_hash);assert.equal(changedInput.recomputed_hash,changedInput.table_hash);
 await pool.query("UPDATE seats SET shift='shift-3' WHERE id='seat-018'");assert.equal((await enqueueVerify()).matches,true);
 console.log(JSON.stringify({additionalVerificationFailures:{badStoredHash,changedInput}}));
 console.log(JSON.stringify({allocationVerification:true,good,bad}));
 }finally{worker.kill('SIGTERM');await new Promise<void>(r=>worker.exitCode!==null?r():worker.once('exit',()=>r()));await new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve()));}
});
