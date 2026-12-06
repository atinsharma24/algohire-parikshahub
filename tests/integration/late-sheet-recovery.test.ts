import assert from 'node:assert/strict';
import {test} from 'node:test';
import {assessmentFixture,board9,fixture} from '../fixtures/assessment.js';

test('a frozen board9 workflow waits repeatedly before and after the late PUT, then scores it once',async t=>{
 const sheets=board9();
 const f=await assessmentFixture(t,sheets);
 const late=sheets[5],otherSheets=sheets.filter(sheet=>sheet!==late);
 await f.open('late-hub');
 for(const sheet of otherSheets)await f.put('late-hub',sheet);
 assert.equal(await f.drain('ingest'),8);
 const w=await f.startWorkflow(1,{'shift-1':'A','shift-2':'B','shift-3':'C'});
 const effectKey=`${w.id}:${late.entry.sheetId}`;
 const waitingJob=async()=>(await f.pool.query("SELECT * FROM jobs WHERE kind='score' AND effect_key=$1",[effectKey])).rows[0];
 await f.drain('score');
 await f.drain('normalise');
 const initial=await f.workflow(w.id);
 assert.deepEqual(initial.expected,w.expected);
 assert.equal(initial.scores.length,8);
 assert.equal(initial.normalisation,null);
 assert.deepEqual(initial.missing,[{
  sheetId:late.entry.sheetId,candidateId:late.entry.candidateId,shift:late.entry.shift,state:'missing'
 }]);

 const firstWait=await waitingJob();
 assert.ok(firstWait.available_at>firstWait.created_at);
 assert.equal(firstWait.attempts,0);
 assert.equal(firstWait.last_error,null);
 assert.equal(firstWait.state,'pending');
 assert.equal(firstWait.lease_token,null);
 for(let i=0;i<firstWait.max_attempts+2;i++){
  await f.due('score',effectKey);
  const wait=await f.workOne('score');
  assert.ok(wait);
  assert.equal(wait.id,firstWait.id);
  assert.equal(wait.attempts,1);
  const persisted=await waitingJob();
  assert.equal(persisted.state,'pending');
  assert.equal(persisted.attempts,0);
  assert.equal(persisted.last_error,null);
 }

 // A stale handler must not refund the attempt or clear the replacement lease.
 await f.due('score',effectKey);
 const stale=await f.claim('score');
 assert.ok(stale);
 await f.pool.query("UPDATE jobs SET lease_until=now()-interval '1 second' WHERE id=$1",[stale.id]);
 const replacement=await f.claim('score');
 assert.ok(replacement);
 await f.scoringJob(stale);
 assert.equal((await waitingJob()).lease_token,replacement.lease_token);
 await f.scoringJob(replacement);
 assert.equal((await waitingJob()).attempts,1,'Expired worker still consumed one genuine attempt');

 await f.open('late-duplicate',[late.entry]);
 const uploads=await Promise.all([f.put('late-hub',late),f.put('late-duplicate',late)]);
 assert.deepEqual(uploads,Array(2).fill({accepted:true,sha256:late.entry.sha256}));
 assert.equal((await f.session('late-hub')).received,9);
 assert.equal((await f.session('late-duplicate')).received,1);
 const {storage}=await import('../../src/storage.js');
 await f.open('late-retry',[late.entry]);
 const unavailable=t.mock.method(storage,'send',()=>assert.fail('An accepted digest must not require object storage for a new receipt'));
 try{
  assert.deepEqual(await f.put('late-retry',late),uploads[0]);
  assert.equal((await f.session('late-retry')).received,1);
 }finally{unavailable.mock.restore();}
 await f.due('score',effectKey);
 assert.equal((await f.workOne('score'))?.id,firstWait.id);
 await f.due('normalise');
 await f.workOne('normalise');
 const accepted=await f.workflow(w.id);
 assert.equal(accepted.state,'scoring');
 assert.equal(accepted.scores.length,8);
 assert.equal(accepted.normalisation,null);
 assert.equal(accepted.missing[0]?.state,'accepted');
 assert.equal((await waitingJob()).attempts,1,'A wait during ingestion preserves the prior failure count');

 assert.equal(await f.drain('ingest'),1);
 await f.due('score',effectKey);
 assert.equal((await f.workOne('score'))?.id,firstWait.id);
 await f.due('normalise');
 await f.drain('normalise');
 const ready=await f.workflow(w.id);
 assert.equal(ready.state,'ready');
 assert.deepEqual(ready.expected,w.expected);
 assert.deepEqual(ready.missing,[]);
 assert.deepEqual(ready.scores.map(score=>score.image_digest),sheets.map(sheet=>sheet.entry.sha256));
 assert.deepEqual(ready.scores.map(score=>score.quarters),[0,-1,-2,0,4,7,-1,4,-1]);
 assert.deepEqual(ready.scores.map(score=>score.wrong),[0,5,2,0,0,1,1,0,1]);
 assert.ok(ready.normalisation);
 const marks=new Map(ready.normalisation.results.map(row=>[row.candidateId,row.normalised]));
 assert.deepEqual(sheets.map(sheet=>marks.get(sheet.entry.candidateId)),[1.17,0.28,-0.62,-0.66,0.36,1.13,-0.24,1.31,-0.24]);
 assert.equal((await f.pool.query("SELECT id FROM alerts")).rowCount,0);
 assert.equal((await f.pool.query("SELECT id FROM outbox WHERE type='SheetCaptured' AND payload->'data'->>'sheetId'=$1",[late.entry.sheetId])).rowCount,1);

 const wrongShift=fixture(6,'shift-1',late.answers);
 const unexpected=fixture(10,'shift-2',late.answers);
 const badIdentity={...late,entry:{...late.entry,sheetId:'wrong-sheet-id'}};
 for(const [session,sheet,reason] of [
  ['wrong-shift',wrongShift,'Sheet is not in allocated roster'],
  ['unknown',unexpected,'Sheet is not in allocated roster'],
  ['bad-identity',badIdentity,'Logical sheet identity differs from board roster'],
 ] as const){
  await f.open(session,[sheet.entry]);
  assert.equal((await f.put(session,sheet,409)).error,`Error: ${reason}`);
  assert.deepEqual(await f.session(session),{received:0,missing:[sheet.entry]});
 }
 // Even a roster row arriving later from a different allocation cannot expand the workflow.
 await f.pool.query("INSERT INTO roster VALUES($1,$2,'2000-01-01','unexpected-allocation')",[unexpected.entry.candidateId,unexpected.entry.shift]);
 const outside=fixture(10,'shift-2',sheets[0].answers);
 await f.open('outside',[outside.entry]);
 assert.match((await f.put('outside',outside,409)).error,/outside the frozen scoring cohort/);
 assert.equal((await f.session('outside')).received,0);
 assert.equal((await f.pool.query("SELECT id FROM sheet_conflicts")).rowCount,4);
 assert.equal((await f.pool.query("SELECT id FROM sheets")).rowCount,9);
 assert.deepEqual(await f.workflow(w.id),ready);
 t.diagnostic(JSON.stringify({fixture:'board9',namespace:f.schema,traceId:f.traceId,identityDigest:f.identityDigest,
  waits:firstWait.max_attempts+2,lateJob:firstWait.id,finalAttempts:(await waitingJob()).attempts,
  scores:ready.scores.length,normalisationDigest:ready.normalisation.digest}));
});
