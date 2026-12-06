import express from 'express';
import {randomUUID,createHash} from 'node:crypto';
import {z} from 'zod';
import {pool,transaction,db} from './db.js';
import {allocate,planAllocation,currentAllocationPolicy,feeState,type Candidate,type Seat,type AllocationPolicy} from './domain.js';
import {emit} from './events.js';
import {enqueue,complete,type Job} from './jobs.js';
import {admin,internal,subject,HttpError} from './http.js';
import {eq} from 'drizzle-orm';
import {paymentTable} from './schema.js';
const gateway=process.env.GATEWAY_URL||'http://localhost:3010';
const secret=process.env.INTERNAL_TOKEN||'local-internal';
const hash=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const compare=(a:string,b:string)=>a<b?-1:a>b?1:0;
async function allocationInput(c:import('pg').PoolClient){
 // The advisory lock serializes planners; SHARE locks also freeze direct owner SQL
 // and payment changes until input, live-table comparison and activation commit.
 await c.query('LOCK TABLE candidates,payments,seats,allocations,allocation_runs IN SHARE MODE');
 const applicants=(await c.query("SELECT c.* FROM candidates c LEFT JOIN payments p ON p.candidate_id=c.id WHERE p.state='paid' OR c.waived")).rows;
 const candidates:Candidate[]=applicants.map(c=>({id:c.id,appliedAt:c.applied_at.toISOString(),preferences:c.preferences,ground:c.ground,scribe:c.scribe})).sort((a,b)=>compare(a.appliedAt,b.appliedAt)||compare(a.id,b.id));
 const seats=((await c.query('SELECT id,centre,shift,district,ground,scribe FROM seats')).rows as Seat[]).sort((a,b)=>compare(a.id,b.id));
 return {applicants,candidates,seats,inputHash:hash({candidates,seats})};
}
async function allocationTableHash(c:import('pg').PoolClient){
 const rows=(await c.query('SELECT candidate_id,seat_id FROM allocations')).rows.sort((a,b)=>compare(a.candidate_id,b.candidate_id));
 return hash(rows.map(r=>[r.candidate_id,r.seat_id]));
}
export async function observe(key:string,status:string,source:string,eventId:string=randomUUID()){
 return transaction(async c=>{
  const p=await c.query('SELECT * FROM payments WHERE provider_key=$1 FOR UPDATE',[key]);if(!p.rowCount)throw new HttpError(404,'Unknown obligation');
  const evidence=await c.query('INSERT INTO payment_evidence VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id',[eventId,key,source,status]);if(!evidence.rowCount)return p.rows[0].state;
  const state=feeState(p.rows[0].state,status);await c.query('UPDATE payments SET state=$1 WHERE provider_key=$2',[state,key]);
  if(state==='paid'&&p.rows[0].state!=='paid')await emit(c,'PaymentConfirmed',{candidateId:p.rows[0].candidate_id,key},eventId);
  return state;
 });
}
export function admissions(app:express.Express){
 app.get('/me',async(req,res)=>res.json({id:subject(req)}));
 app.post('/payments',async(req,res)=>{
  const id=subject(req),key=`exam-fee:${id}`;
  const candidate=(await pool.query('SELECT waived FROM candidates WHERE id=$1',[id])).rows[0];if(!candidate)throw new HttpError(404,'Candidate missing');
  if(candidate.waived){res.json({state:'waived'});return;}
  await pool.query("INSERT INTO payments VALUES($1,$2,'pending',50000) ON CONFLICT DO NOTHING",[id,key]);
  try{const r=await fetch(`${gateway}/charge`,{method:'POST',headers:{'content-type':'application/json',authorization:`Bearer ${secret}`},body:JSON.stringify({key,candidateId:id,timeout:req.body?.timeout===true}),signal:AbortSignal.timeout(2000)});if(r.ok)await observe(key,'success','charge');}catch{/* Unknown provider outcome; query the same key. */}
  res.json((await db.select({state:paymentTable.state,provider_key:paymentTable.providerKey}).from(paymentTable).where(eq(paymentTable.candidateId,id)))[0]);
 });
 app.post('/payments/callback',internal,async(req,res)=>{
  const b=z.object({key:z.string(),status:z.enum(['success','pending','conflict']),eventId:z.uuid(),amount:z.literal(50000),currency:z.literal('INR')}).parse(req.body);
  res.json({state:await observe(b.key,b.status,'callback',b.eventId)});
 });
 app.post('/payments/reconcile',internal,async(_req,res)=>{
  const pending=await pool.query("SELECT provider_key FROM payments WHERE state='pending'");
  for(const p of pending.rows){const r=await fetch(`${gateway}/charge/${encodeURIComponent(p.provider_key)}`,{headers:{authorization:`Bearer ${secret}`},signal:AbortSignal.timeout(2000)});if(r.ok){const b=await r.json() as {status:string;amount:number;currency:string};if(b.amount===50000&&b.currency==='INR')await observe(p.provider_key,b.status,'query');}}
  res.json({checked:pending.rowCount});
 });
 app.post('/allocate/verify',admin,async(req,res)=>{
  const id=await transaction(c=>enqueue(c,'allocate-verify',`verify:${randomUUID()}`,{},req.traceId));res.status(202).json({jobId:id});
 });
 app.post('/allocate',admin,async(req,res)=>{
  if((await pool.query("SELECT 1 FROM allocation_runs WHERE status='active' LIMIT 1")).rowCount){const changed=await pool.query("SELECT c.id FROM candidates c LEFT JOIN payments p ON p.candidate_id=c.id LEFT JOIN allocations a ON a.candidate_id=c.id WHERE (p.state='paid' OR c.waived) AND a.candidate_id IS NULL LIMIT 1");if(changed.rowCount)throw new HttpError(409,'Frozen allocation cohort changed');}
  const id=await transaction(c=>enqueue(c,'allocate',`allocate:${randomUUID()}`,{},req.traceId));res.status(202).json({jobId:id||null});});
 app.get('/admin/state',admin,async(_req,res)=>res.json({payments:(await pool.query('SELECT candidate_id,state FROM payments ORDER BY candidate_id')).rows,allocations:(await pool.query('SELECT * FROM allocations ORDER BY candidate_id')).rows,runs:(await pool.query('SELECT * FROM allocation_runs')).rows,verifications:(await pool.query('SELECT * FROM allocation_verifications ORDER BY created_at,id')).rows}));
}
export async function allocationJob(job:Job){
 await complete(job,async c=>{
  await c.query('SELECT pg_advisory_xact_lock(8101)');
  const {applicants,candidates,seats,inputHash}=await allocationInput(c);
  const prior=(await c.query("SELECT * FROM allocation_runs WHERE status='active'")).rows;
  const policy:AllocationPolicy=prior[0]?.policy||currentAllocationPolicy;
  const plan=planAllocation(candidates,seats,policy),assignments=plan.assignments,outputHash=hash([...assignments].map(([candidateId,s])=>[candidateId,s.id]));
  if(prior.length){if(prior[0].input_hash!==inputHash)throw new Error('Frozen allocation cohort changed');if(prior[0].output_hash!==outputHash)throw new Error('Allocation output hash mismatch');if(await allocationTableHash(c)!==outputHash)throw new Error('Allocation table mismatch');return;}
  // An empty cohort must never activate a run or emit AllocationClosed: that would
  // irreversibly freeze zero candidates. Record an explicit outcome; the job completes done.
  if(!candidates.length){await c.query('INSERT INTO alerts(id,job_id,reason) VALUES($1,$2,$3)',[randomUUID(),job.id,'Allocation not activated: no eligible candidates']);return;}
  // Same deterministic blocked input is evidence already recorded, not a retry.
  if((await c.query('SELECT 1 FROM allocation_runs WHERE input_hash=$1',[inputHash])).rowCount)return;
  const runId=randomUUID(),blocked=plan.unplaced.length>0;
  const staged={assignments:[...assignments].map(([id,s])=>[id,s.id]),unplaced:plan.unplaced,certificates:plan.certificates,stats:plan.stats};
  await c.query('INSERT INTO allocation_runs(id,input_hash,output_hash,policy,status,deficit,plan) VALUES($1,$2,$3,$4,$5,$6,$7)',[runId,inputHash,outputHash,policy,blocked?'blocked':'active',blocked?{unplaced:plan.unplaced,certificates:plan.certificates,stats:plan.stats}:null,staged]);
  if(blocked){await c.query('INSERT INTO alerts(id,job_id,reason) VALUES($1,$2,$3)',[randomUUID(),job.id,`Allocation blocked: ${plan.unplaced.length} unplaced; see run ${runId} deficit`]);return;}
  const values=[...assignments].map(([candidateId,s])=>({candidate_id:candidateId,seat_id:s.id}));
  await c.query('INSERT INTO allocations SELECT candidate_id,seat_id FROM jsonb_to_recordset($1::jsonb) AS x(candidate_id text,seat_id text)',[JSON.stringify(values)]);
  const byId=new Map(applicants.map(c=>[c.id,c]));
  for(const [candidateId,seat] of assignments){const applicant=byId.get(candidateId)!;await emit(c,'SeatAllocated',{candidateId,seat,allocationId:runId,dob:applicant.dob.toISOString().slice(0,10),photoVersion:applicant.photo_version},job.trace_id);}
  await emit(c,'AllocationClosed',{allocationId:runId,expectedCount:assignments.size,identityDigest:hash([...assignments.keys()].sort())},job.trace_id);
 });
}
declare global {namespace Express {interface Request {traceId:string}}}

// Verification owns its terminal transaction so mismatch evidence survives and a
// deterministic mismatch is dead immediately, rather than retried or rolled back.
export async function allocationVerificationJob(job:Job){
 await transaction(async c=>{
  const valid=await c.query("SELECT id FROM jobs WHERE id=$1 AND lease_token=$2 AND state='running' AND lease_until>now() FOR UPDATE",[job.id,job.lease_token]);if(!valid.rowCount)return;
  await c.query('SELECT pg_advisory_xact_lock(8101)');
  const {candidates,seats,inputHash}=await allocationInput(c);
  const prior=(await c.query("SELECT * FROM allocation_runs WHERE status='active' ORDER BY created_at,id")).rows[0];
  let recomputed:string|null=null,reversed:string|null=null,error:string|null=null;
  try{recomputed=hash([...allocate(candidates,seats,prior?.policy||currentAllocationPolicy)].map(([id,s])=>[id,s.id]));reversed=hash([...allocate([...candidates].reverse(),[...seats].reverse(),prior?.policy||currentAllocationPolicy)].map(([id,s])=>[id,s.id]));}catch(e){error=String(e);}
  const tableHash=await allocationTableHash(c);
  const matches=!!prior&&prior.input_hash===inputHash&&recomputed!==null&&recomputed===reversed&&recomputed===prior.output_hash&&recomputed===tableHash;
  await c.query('INSERT INTO allocation_verifications(id,job_id,run_id,input_hash,recomputed_hash,reversed_hash,stored_hash,table_hash,matches,error) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[randomUUID(),job.id,prior?.id||null,inputHash,recomputed,reversed,prior?.output_hash||null,tableHash,matches,error]);
  if(!matches)await c.query('INSERT INTO alerts(id,job_id,reason) VALUES($1,$2,$3)',[randomUUID(),job.id,error||'Allocation verification mismatch']);
  await c.query("UPDATE jobs SET state=$2,last_error=$3,lease_until=NULL,lease_token=NULL WHERE id=$1",[job.id,matches?'done':'dead',matches?null:error||'Allocation verification mismatch']);
 });
}
