import assert from 'node:assert/strict';
import {test} from 'node:test';
import {interruptUpload} from '../../scripts/upload-interruption.js';
import {assessmentFixture,board9,fixture,type SheetFixture} from '../fixtures/assessment.js';

const seeds=[20261205,20261206,20261207,20261208];
const actions=['open','full','abort','duplicate','conflict','workflow','workers'] as const;

test('invariant 4 on seeded real upload and workflow sequences',async t=>{
 const sheets=board9().slice(0,6);
 const f=await assessmentFixture(t,sheets);
 for(const seed of seeds)await t.test(`seed ${seed}`,async run=>{
  await f.pool.query(`TRUNCATE publications,normalisations,scores,workflows,answer_keys,
   upload_receipts,sheets,sheet_conflicts,upload_sessions,alerts,jobs,outbox`);
  let randomState=seed;
  function choose<T>(items:readonly T[]){
   randomState=(Math.imul(randomState,1664525)+1013904223)>>>0;
   return items[Math.floor(randomState/2**32*items.length)];
  }
  const accepted=new Map<string,string>();
  const sessions=new Map<string,{manifest:SheetFixture[];received:Set<string>}>();
  const conflicts=new Set<string>();
  const history:string[]=[];
  let workflowId:string|undefined;
  const primary='primary';
  async function open(session:string,manifest=sheets){
   await f.open(session,manifest.map(sheet=>sheet.entry));
   sessions.set(session,{manifest,received:new Set()});
  }
  async function full(session:string,sheet:SheetFixture){
   const {sheetId,sha256}=sheet.entry;
   assert.deepEqual(await f.put(session,sheet),{accepted:true,sha256});
   assert.equal(accepted.get(sheetId)??sha256,sha256);
   accepted.set(sheetId,sha256);
   sessions.get(session)!.received.add(sheetId);
  }
  async function workflow(){
   const w=await f.startWorkflow(1,{'shift-1':'A','shift-2':'B'});
   assert.equal(w.id,workflowId??w.id);
   workflowId=w.id;
  }
  async function compare(session:string){
   const sheetRows=(await f.pool.query('SELECT id,digest FROM sheets')).rows;
   const scoreRows=(await f.pool.query('SELECT workflow_id,sheet_id,key_version,image_digest FROM scores')).rows;
   const effects=(await f.pool.query("SELECT kind,effect_key FROM jobs WHERE kind='ingest'")).rows;
   const captures=(await f.pool.query("SELECT payload->'data'->>'sheetId' AS id,payload->'data'->>'digest' AS digest FROM outbox WHERE type='SheetCaptured'")).rows;
   const conflictRows=(await f.pool.query('SELECT sheet_id,digest FROM sheet_conflicts')).rows;
   assert.deepEqual(new Map(sheetRows.map(row=>[row.id,row.digest])),accepted);
   assert.deepEqual(new Map(captures.map(row=>[row.id,row.digest])),accepted);
   assert.equal(captures.length,accepted.size);
   assert.deepEqual(effects.map(row=>row.effect_key).sort(),[...accepted.keys()].sort());
   assert.deepEqual(new Set(conflictRows.map(row=>`${row.sheet_id}:${row.digest}`)),conflicts);
   assert.equal(new Set(scoreRows.map(row=>row.sheet_id)).size,scoreRows.length);
   for(const row of scoreRows){
    assert.equal(row.workflow_id,workflowId);
    assert.equal(row.key_version,1);
    assert.equal(row.image_digest,accepted.get(row.sheet_id));
   }
   const expected=sessions.get(session)!;
   assert.deepEqual(await f.session(session),{
    received:expected.received.size,
    missing:expected.manifest.filter(sheet=>!expected.received.has(sheet.entry.sheetId)).map(sheet=>sheet.entry)
   });
  }
  await open(primary);
  try{
   for(let sequence=0;sequence<40;sequence++){
    const action=choose(actions),sheet=choose(sheets),session=`seq-${sequence}`;
    history.push(`${action} ${sheet.entry.sheetId}`);
    let receiptSession=primary;
    switch(action){
     case 'open':
      await open(session);
      await f.open(session);
      receiptSession=session;
      break;
     case 'full':
      await full(primary,sheet);
      break;
     case 'abort':
      await open(session,[sheet]);
      await interruptUpload(new URL(f.uploadPath(session,sheet.entry),f.base),f.internal,sheet.bytes);
      receiptSession=session;
      break;
     case 'duplicate':
      await open(session);
      await full(session,sheet);
      await full(session,sheet);
      receiptSession=session;
      break;
     case 'conflict': {
      await full(primary,sheet);
      const {candidateId,shift,sheetId}=sheet.entry;
      const alternate=fixture(Number(candidateId.slice('demo-'.length)),shift,sheet.answers.map((answer,i)=>i===0?(answer==='D'?'C':'D'):answer));
      await open(session,[alternate]);
      assert.deepEqual(await f.put(session,alternate,409),{accepted:false,sha256:alternate.entry.sha256});
      conflicts.add(`${sheetId}:${alternate.entry.sha256}`);
      receiptSession=session;
      break;
     }
     case 'workflow':
      await workflow();
      break;
     case 'workers':
      await f.workOne('ingest');
      await f.workOne('score');
      await f.workOne('normalise');
      break;
    }
    await compare(receiptSession);
   }
   await workflow();
   for(const sheet of sheets)await full(primary,sheet);
   await f.drain('ingest');
   await f.due('score');
   await f.drain('score');
   await f.due('normalise');
   await f.drain('normalise');
   for(const session of sessions.keys())await compare(session);
   const result=await f.workflow(workflowId!);
   assert.equal(result.state,'ready');
   assert.deepEqual(result.missing,[]);
   assert.deepEqual(result.scores.map(row=>row.sheet_id).sort(),sheets.map(sheet=>sheet.entry.sheetId).sort());
   assert.ok(result.normalisation);
   run.diagnostic(JSON.stringify({seed,actions:history.length,namespace:f.schema,traceId:f.traceId,identityDigest:f.identityDigest,
    accepted:accepted.size,scores:result.scores.length,conflicts:conflicts.size,normalisationDigest:result.normalisation.digest}));
  }catch(error){
   run.diagnostic(JSON.stringify({seed,executedPrefix:history,namespace:f.schema,traceId:f.traceId}));
   throw error;
  }
 });
});
