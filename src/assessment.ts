import express from 'express';
import {createHash,randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {z} from 'zod';
import {pool,transaction} from './db.js';
import {admin,internal,HttpError} from './http.js';
import {enqueue,complete,cut,type Job} from './jobs.js';
import {ensureBucket,writeObject,readPdf} from './storage.js';
import {emit} from './events.js';
import {score,normalise,type AnswerKey,type ScoreInput} from './scoring.js';
const digest=(bytes:Uint8Array|string)=>createHash('sha256').update(bytes).digest('hex');
const item=z.object({sheetId:z.string().regex(/^[a-zA-Z0-9-]{1,100}$/),candidateId:z.string(),shift:z.string(),sha256:z.string().regex(/^[a-f0-9]{64}$/)});
const manifestSchema=z.array(item).min(1).max(10000);
const question=z.object({accepted:z.array(z.enum(['A','B','C','D'])).max(4),dropped:z.boolean()}).refine(q=>q.dropped||q.accepted.length>0,'Non-dropped question needs an answer');
const scanAnswers=z.array(z.enum(['A','B','C','D']).nullable()).min(4).max(150);
const contentConflict='Logical identity/content conflict';

async function recordSheetConflict(c:Pick<PoolClient,'query'>,sessionId:string,sheetId:string,hash:string,reason:string){
 await c.query('INSERT INTO sheet_conflicts(id,sheet_id,digest,session_id,reason) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING',[randomUUID(),sheetId,hash,sessionId,reason]);
}

async function deferAssessmentJob(c:Pick<PoolClient,'query'>,job:Job,seconds:number){
 const deferred=await c.query(`UPDATE jobs SET state='pending',attempts=attempts-1,
  available_at=now()+make_interval(secs=>$3),lease_token=NULL,lease_until=NULL
  WHERE id=$1 AND lease_token=$2 AND state='running' AND lease_until>now()`,[job.id,job.lease_token,seconds]);
 return deferred.rowCount===1;
}

export function assessment(app:express.Express){
 app.post('/uploads',internal,async(req,res)=>{
  const b=z.object({sessionId:z.string().max(100),hub:z.string().max(100),manifest:manifestSchema}).parse(req.body);
  if(new Set(b.manifest.map(x=>x.sheetId)).size!==b.manifest.length)throw new HttpError(400,'Duplicate sheet identity in manifest');
  const result=await transaction(async c=>{await c.query('INSERT INTO upload_sessions(id,hub,manifest) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[b.sessionId,b.hub,JSON.stringify(b.manifest)]);const prior=(await c.query('SELECT manifest,manifest=$2::jsonb AS matches FROM upload_sessions WHERE id=$1',[b.sessionId,JSON.stringify(b.manifest)])).rows[0];if(!prior.matches)throw new HttpError(409,'Session manifest conflict');return prior;});res.json(result);
 });
 app.get('/uploads/:session',internal,async(req,res)=>{const session=(await pool.query('SELECT * FROM upload_sessions WHERE id=$1',[req.params.session])).rows[0];if(!session)throw new HttpError(404,'Session not found');const received=new Set((await pool.query('SELECT sheet_id FROM upload_receipts WHERE session_id=$1',[req.params.session])).rows.map(r=>r.sheet_id));res.json({missing:session.manifest.filter((i:any)=>!received.has(i.sheetId)),received:received.size});});
 app.put('/uploads/:session/:sheet',internal,express.raw({type:'application/octet-stream',limit:'2mb'}),async(req,res)=>{
  if(!Buffer.isBuffer(req.body))throw new HttpError(400,'Expected binary image');
  const session=(await pool.query('SELECT * FROM upload_sessions WHERE id=$1',[req.params.session])).rows[0];
  const entry=(session?.manifest as z.infer<typeof manifestSchema>|undefined)?.find(x=>x.sheetId===req.params.sheet);
  if(!entry)throw new HttpError(404,'Unknown manifest entry');
  const hash=digest(req.body);
  if(entry.sheetId!==`exam-2026-${entry.candidateId}-${entry.shift}`){
   const reason='Logical sheet identity differs from board roster';
   await recordSheetConflict(pool,session.id,entry.sheetId,hash,reason);
   throw new HttpError(409,reason);
  }
  if(hash!==entry.sha256)throw new HttpError(422,'SHA256 mismatch');
  // An accepted receipt retry needs no object write. Concurrent first uploads
  // use distinct keys so the losing writer cannot truncate the accepted image.
  let objectKey:string|undefined;
  if(!(await pool.query('SELECT 1 FROM sheets WHERE id=$1',[entry.sheetId])).rowCount){
   objectKey=`sheets/${hash}/${randomUUID()}`;
   await ensureBucket();
   await writeObject(objectKey,req.body,'application/octet-stream');
  }
  const rejection=await transaction(async c=>{
   await c.query('SELECT pg_advisory_xact_lock(8112)');
   const reject=async(reason:string)=>{
    await recordSheetConflict(c,session.id,entry.sheetId,hash,reason);
    return reason;
   };
   const roster=(await c.query('SELECT shift FROM roster WHERE candidate_id=$1',[entry.candidateId])).rows[0];
   if(!roster||roster.shift!==entry.shift)return reject('Sheet is not in allocated roster');
   const old=(await c.query('SELECT * FROM sheets WHERE id=$1 OR (candidate_id=$2 AND shift=$3)',[entry.sheetId,entry.candidateId,entry.shift])).rows[0];
   if(old&&(old.id!==entry.sheetId||old.digest!==hash||old.candidate_id!==entry.candidateId||old.shift!==entry.shift)){
    return reject(contentConflict);
   }
   if(!old){
    // The workflow freezes expected identities. Their image bytes can arrive later.
    const identity=JSON.stringify([{sheetId:entry.sheetId,candidateId:entry.candidateId,shift:entry.shift}]);
    const {frozen,expected}=(await c.query(`SELECT EXISTS (SELECT 1 FROM workflows) AS frozen,
     EXISTS (SELECT 1 FROM workflows WHERE expected @> $1::jsonb) AS expected`,[identity])).rows[0];
    if(frozen&&!expected)return reject('Sheet is outside the frozen scoring cohort');
    if(!objectKey)throw new Error('Sheet disappeared during upload');
    await c.query("INSERT INTO sheets(id,candidate_id,shift,digest,object_key,state) VALUES($1,$2,$3,$4,$5,'accepted')",[entry.sheetId,entry.candidateId,entry.shift,hash,objectKey]);
    await enqueue(c,'ingest',entry.sheetId,{sheetId:entry.sheetId},req.traceId);
    await emit(c,'SheetCaptured',{sheetId:entry.sheetId,digest:hash},req.traceId);
   }
   await c.query('INSERT INTO upload_receipts VALUES($1,$2) ON CONFLICT DO NOTHING',[session.id,entry.sheetId]);
   return null;
  });
  if(rejection&&rejection!==contentConflict)throw new HttpError(409,rejection);
  res.status(rejection?409:200).json({accepted:!rejection,sha256:hash});
 });
 app.post('/keys',admin,async(req,res)=>{
  const b=z.object({version:z.number().int().positive(),content:z.record(z.string(),z.array(question).min(4).max(150)),reason:z.string().min(1)}).parse(req.body);
  const content=JSON.stringify(b.content);
  await transaction(async c=>{
   await c.query('INSERT INTO answer_keys(version,content,reason) VALUES($1,$2,$3) ON CONFLICT (version) DO NOTHING',[b.version,content,b.reason]);
   // A separate statement sees the committed winner after a concurrent insert.
   const {matches}=(await c.query('SELECT content=$2::jsonb AS matches FROM answer_keys WHERE version=$1',[b.version,content])).rows[0];
   if(!matches)throw new HttpError(409,'Immutable key conflict');
  });
  res.status(201).json({version:b.version});
 });
 app.post('/workflows',admin,async(req,res)=>{
  const b=z.object({keyVersion:z.number().int(),reason:z.string().min(1)}).parse(req.body);
  const workflow=await transaction(async c=>{
   await c.query('SELECT pg_advisory_xact_lock(8112)');
   const old=(await c.query('SELECT * FROM workflows WHERE key_version=$1',[b.keyVersion])).rows[0];if(old)return old;
   const key=(await c.query('SELECT * FROM answer_keys WHERE version=$1',[b.keyVersion])).rows[0];if(!key)throw new HttpError(404,'Unknown key');
   const roster=(await c.query('SELECT * FROM roster ORDER BY candidate_id')).rows;if(!roster.length)throw new HttpError(409,'No roster');
   const manifests=(await c.query('SELECT * FROM allocation_manifests')).rows;
   if(manifests.length!==1||roster.some(r=>r.allocation_id!==manifests[0].allocation_id)||roster.length!==manifests[0].expected_count||digest(JSON.stringify(roster.map(r=>r.candidate_id).sort()))!==manifests[0].identity_digest)throw new HttpError(409,'Allocation identity manifest is not complete');
   if(roster.some(r=>!key.content[r.shift]))throw new HttpError(409,'Key missing a shift');
   const expected=roster.map(r=>({candidateId:r.candidate_id,sheetId:`exam-2026-${r.candidate_id}-${r.shift}`,shift:r.shift,dob:r.dob.toISOString().slice(0,10)}));
   // Logical sheet identity is board-issued and independent of session/hub/file name.
   const id=randomUUID();await c.query("INSERT INTO workflows(id,key_version,state,expected,reason,trace_id) VALUES($1,$2,'scoring',$3,$4,$5)",[id,b.keyVersion,JSON.stringify(expected),b.reason,req.traceId]);
   for(const entry of expected)await enqueue(c,'score',`${id}:${entry.sheetId}`,{workflowId:id,...entry},req.traceId);
   await enqueue(c,'normalise',id,{workflowId:id},req.traceId);await emit(c,'ScoringStarted',{workflowId:id,keyVersion:b.keyVersion,expected:expected.length},req.traceId);
   return (await c.query('SELECT * FROM workflows WHERE id=$1',[id])).rows[0];
  });res.status(202).json(workflow);
 });
 app.post('/workflows/:id/resume',admin,async(req,res)=>{await transaction(async c=>{const w=(await c.query('SELECT * FROM workflows WHERE id=$1 FOR UPDATE',[req.params.id])).rows[0];if(!w)throw new HttpError(404,'Workflow missing');if(w.state==='ready')return;await c.query("UPDATE jobs SET state='pending',attempts=0,available_at=now(),lease_token=NULL,lease_until=NULL WHERE kind IN ('normalise','score') AND payload->>'workflowId'=$1 AND state='dead'",[w.id]);await c.query("UPDATE workflows SET state='scoring' WHERE id=$1",[w.id]);});res.json({resumed:true});});
 app.get('/workflows/:id',admin,async(req,res)=>{
  const w=(await pool.query('SELECT * FROM workflows WHERE id=$1',[req.params.id])).rows[0];
  if(!w)throw new HttpError(404,'Unknown workflow');
  const missing=(await pool.query(`SELECT e."sheetId",e."candidateId",e.shift,
    CASE WHEN s.id IS NULL THEN 'missing'
         WHEN s.state='accepted' AND j.state='dead' THEN 'ingest_failed'
         ELSE s.state END AS state
   FROM jsonb_to_recordset($1::jsonb) AS e("sheetId" text,"candidateId" text,shift text)
   LEFT JOIN sheets s ON s.id=e."sheetId"
   LEFT JOIN jobs j ON j.kind='ingest' AND j.effect_key=e."sheetId"
   WHERE s.state IS DISTINCT FROM 'ready' ORDER BY e."sheetId"`,[JSON.stringify(w.expected)])).rows;
  res.json({...w,missing,scores:(await pool.query('SELECT * FROM scores WHERE workflow_id=$1 ORDER BY sheet_id',[w.id])).rows,normalisation:(await pool.query('SELECT * FROM normalisations WHERE workflow_id=$1',[w.id])).rows[0]||null});
 });
 app.get('/admin/state',admin,async(_req,res)=>res.json({roster:(await pool.query('SELECT * FROM roster ORDER BY candidate_id')).rows,manifests:(await pool.query('SELECT * FROM allocation_manifests')).rows,sheets:(await pool.query('SELECT * FROM sheets ORDER BY id')).rows,conflicts:(await pool.query('SELECT * FROM sheet_conflicts')).rows,workflows:(await pool.query('SELECT * FROM workflows ORDER BY key_version')).rows}));
}
// The local scanning simulator produces a PGM image with a machine-readable
// comment. This exercises real image bytes/storage, not production OMR accuracy.
export function scanImage(answers:(string|null)[],corrupt=false){return Buffer.from(corrupt?'corrupt-image':`P2\n# answers:${JSON.stringify(answers)}\n2 2\n255\n0 255 255 0\n`);}
function decodeScan(bytes:Uint8Array){
 const match=/^P2\n# answers:(\[[^\n]+\])\n2 2\n255\n0 255 255 0\n$/.exec(Buffer.from(bytes).toString());
 if(!match)return null;
 let parsed:unknown;
 try{parsed=JSON.parse(match[1]);}catch{return null;}
 const answers=scanAnswers.safeParse(parsed);
 return answers.success?answers.data:null;
}
export async function ingestJob(job:Job){const sheet=(await pool.query('SELECT * FROM sheets WHERE id=$1',[job.payload.sheetId])).rows[0];const bytes=await readPdf(sheet.object_key);if(digest(bytes)!==sheet.digest)throw new Error('Stored image digest mismatch');
 const answers=decodeScan(bytes);
 if(!answers){await complete(job,async c=>{await c.query("UPDATE sheets SET state='quarantined' WHERE id=$1",[sheet.id]);await c.query('INSERT INTO alerts VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[randomUUID(),job.id,'Corrupt PGM image requires review']);await emit(c,'SheetQuarantined',{sheetId:sheet.id,reason:'Corrupt image'},job.trace_id);});return;}
 await cut(job,'afterRead');
 await complete(job,async c=>{await c.query("UPDATE sheets SET state='ready',answers=$2 WHERE id=$1",[sheet.id,JSON.stringify(answers)]);await emit(c,'SheetReady',{sheetId:sheet.id},job.trace_id);});
}
export async function scoringJob(job:Job){
 const sheet=(await pool.query(`SELECT s.*,j.state AS ingest_state FROM sheets s
  LEFT JOIN jobs j ON j.kind='ingest' AND j.effect_key=s.id WHERE s.id=$1`,[job.payload.sheetId])).rows[0];
 if(!sheet||(sheet.state==='accepted'&&sheet.ingest_state!=='dead')){
  await deferAssessmentJob(pool,job,5);return;
 }
 if(sheet.state==='quarantined')throw new Error('Required sheet is quarantined');
 if(sheet.state!=='ready')throw new Error('Required sheet ingestion failed');
 const w=(await pool.query('SELECT * FROM workflows WHERE id=$1',[job.payload.workflowId])).rows[0];
 const key=(await pool.query('SELECT content FROM answer_keys WHERE version=$1',[w.key_version])).rows[0].content as AnswerKey;
 const result=score(sheet.answers,key[sheet.shift]);await cut(job,'afterCompute');
 await complete(job,async c=>{await c.query('INSERT INTO scores(workflow_id,sheet_id,image_digest,key_version,quarters,wrong,outcomes) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING',[w.id,sheet.id,sheet.digest,w.key_version,result.quarters,result.wrong,JSON.stringify(result.outcomes)]);});await cut(job,'afterCommit');
}
export async function normalisationJob(job:Job){
 const w=(await pool.query('SELECT * FROM workflows WHERE id=$1',[job.payload.workflowId])).rows[0];
 const rows=(await pool.query('SELECT s.*,sh.candidate_id,sh.shift,r.dob FROM scores s JOIN sheets sh ON sh.id=s.sheet_id JOIN roster r ON r.candidate_id=sh.candidate_id WHERE s.workflow_id=$1 ORDER BY sh.candidate_id',[w.id])).rows;
 const expected=w.expected as ScoreInput[];
 const actual=new Map(rows.map(r=>[r.sheet_id,r]));
 if(expected.length!==rows.length||expected.some(e=>!actual.has(e.sheetId)||actual.get(e.sheetId)!.key_version!==w.key_version)){
  // Waiting is durable and does not consume a retry budget. A dead prerequisite
  // blocks the workflow visibly while unrelated jobs continue.
  await transaction(async c=>{
   if(!await deferAssessmentJob(c,job,1))return;
   const dead=(await c.query("SELECT 1 FROM jobs WHERE state='dead' AND payload->>'workflowId'=$1 LIMIT 1",[w.id])).rowCount;
   await c.query("UPDATE workflows SET state=$2 WHERE id=$1 AND state<>'ready'",[w.id,dead?'blocked':'scoring']);
  });return;
 }
 const input=expected.map(e=>{const r=actual.get(e.sheetId)!;return {...e,answers:[],quarters:r.quarters,wrong:r.wrong,outcomes:r.outcomes};});const result=normalise(input);
 await complete(job,async c=>{await c.query('INSERT INTO normalisations VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',[w.id,result.parameters,JSON.stringify(result.results),digest(JSON.stringify(result))]);await c.query("UPDATE workflows SET state='ready' WHERE id=$1",[w.id]);await emit(c,'ResultRevisionReady',{workflowId:w.id,keyVersion:w.key_version,digest:digest(JSON.stringify(result))},job.trace_id);});
}
