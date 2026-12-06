import assert from 'node:assert/strict';
import {test} from 'node:test';
import {assessmentFixture,fixture} from '../fixtures/assessment.js';

test('scenario 16 quarantines malformed scan content, alerts, and scores the other eleven sheets',async t=>{
 const sheets=Array.from({length:12},(_,index)=>{
  const shift=`shift-${index%3+1}`;
  return index===8
   ?fixture(9,shift,Array(6).fill(null),undefined,Buffer.from('P2\n# answers:[invalid JSON]\n2 2\n255\n0 255 255 0\n'))
   :fixture(index+1,shift,['A','B',null,'C',index%2===0?'A':null,'A']);
 });
 const poison=sheets[8],good=sheets.filter(sheet=>sheet!==poison);
 const f=await assessmentFixture(t,sheets);
 await f.open('poisoned-hub');
 await f.put('poisoned-hub',poison);
 for(const sheet of good)await f.put('poisoned-hub',sheet);
 await f.pool.query("UPDATE jobs SET priority=0 WHERE kind='ingest' AND effect_key=$1",[poison.entry.sheetId]);
 const quarantineJob=await f.workOne('ingest');
 assert.equal(quarantineJob?.payload.sheetId,poison.entry.sheetId);
 assert.equal((await f.pool.query("SELECT id FROM sheets WHERE state='ready'")).rowCount,0);
 assert.equal(await f.drain('ingest'),11);
 const states=(await f.pool.query('SELECT id,digest,state FROM sheets')).rows;
 assert.equal(states.filter(sheet=>sheet.state==='ready').length,11);
 assert.deepEqual(states.filter(sheet=>sheet.state==='quarantined'),[{
  id:poison.entry.sheetId,digest:poison.entry.sha256,state:'quarantined'
 }]);

 const w=await f.startWorkflow(16,{'shift-1':'A','shift-2':'A','shift-3':'A'});
 await f.drain('score');
 const effectKey=`${w.id}:${poison.entry.sheetId}`;
 const readScoreJob=async()=>(await f.pool.query("SELECT * FROM jobs WHERE kind='score' AND effect_key=$1",[effectKey])).rows[0];
 let scoreJob=await readScoreJob();
 assert.equal(scoreJob.state,'pending');
 assert.match(scoreJob.last_error,/Required sheet is quarantined/);
 const maxAttempts=scoreJob.max_attempts;
 for(let i=scoreJob.attempts;i<maxAttempts;i++){
  await f.due('score',effectKey);
  assert.equal((await f.workOne('score'))?.id,scoreJob.id);
 }
 scoreJob=await readScoreJob();
 assert.equal(scoreJob.state,'dead');
 assert.equal(scoreJob.attempts,maxAttempts);
 await f.drain('normalise');
 const blocked=await f.workflow(w.id);
 assert.equal(blocked.state,'blocked');
 assert.equal(blocked.normalisation,null);
 assert.deepEqual(blocked.missing,[{sheetId:poison.entry.sheetId,candidateId:'demo-9',shift:poison.entry.shift,state:'quarantined'}]);
 assert.equal(blocked.scores.length,11);
 for(const row of blocked.scores){
  const sheet=good.find(s=>s.entry.sheetId===row.sheet_id);
  assert.ok(sheet);
  assert.equal(row.image_digest,sheet.entry.sha256);
  assert.equal(row.key_version,16);
  assert.equal(row.wrong,2);
  assert.equal(row.quarters,sheet.answers[4]==='A'?10:6);
 }
 const alerts=(await f.pool.query('SELECT job_id,reason FROM alerts')).rows;
 assert.equal(alerts.length,2);
 assert.match(alerts.find(alert=>alert.job_id===quarantineJob?.id)?.reason??'',/Corrupt PGM image requires review/);
 assert.match(alerts.find(alert=>alert.job_id===scoreJob.id)?.reason??'',/Required sheet is quarantined/);
 assert.equal((await f.pool.query("SELECT id FROM outbox WHERE type='SheetQuarantined'")).rowCount,1);
 await f.call('/publications',409,{revision:1,workflowId:w.id,publishAt:'2090-01-01T12:00:00.000Z',reason:'Blocked fixture',finalKey:true});
 assert.equal((await f.pool.query('SELECT revision FROM publications')).rowCount,0);
 t.diagnostic(JSON.stringify({fixture:'poison16',namespace:f.schema,traceId:f.traceId,identityDigest:f.identityDigest,
  quarantined:1,quarantineJob:quarantineJob?.id,scoreJob:scoreJob.id,attempts:scoreJob.attempts,
  scoredAfterQuarantine:blocked.scores.length,workflow:blocked.state,alerts:alerts.length}));
});
