import express from 'express';
import {randomUUID,createHash} from 'node:crypto';
import {z} from 'zod';
import {pool,transaction,db} from './db.js';
import {allocate,feeState,type Candidate,type Seat} from './domain.js';
import {emit} from './events.js';
import {enqueue,complete,type Job} from './jobs.js';
import {admin,internal,subject,HttpError} from './http.js';
import {eq} from 'drizzle-orm';
import {paymentTable} from './schema.js';
const gateway=process.env.GATEWAY_URL||'http://localhost:3010';
const secret=process.env.INTERNAL_TOKEN||'local-internal';
const hash=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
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
 app.post('/allocate',admin,async(req,res)=>{
  if((await pool.query('SELECT 1 FROM allocation_runs LIMIT 1')).rowCount){const changed=await pool.query("SELECT c.id FROM candidates c LEFT JOIN payments p ON p.candidate_id=c.id LEFT JOIN allocations a ON a.candidate_id=c.id WHERE (p.state='paid' OR c.waived) AND a.candidate_id IS NULL LIMIT 1");if(changed.rowCount)throw new HttpError(409,'Frozen allocation cohort changed');}
  const id=await transaction(c=>enqueue(c,'allocate','exam-2026',{},req.traceId));res.status(202).json({jobId:id||null});});
 app.get('/admin/state',admin,async(_req,res)=>res.json({payments:(await pool.query('SELECT candidate_id,state FROM payments ORDER BY candidate_id')).rows,allocations:(await pool.query('SELECT * FROM allocations ORDER BY candidate_id')).rows,runs:(await pool.query('SELECT * FROM allocation_runs')).rows}));
}
export async function allocationJob(job:Job){
 await complete(job,async c=>{
  await c.query('SELECT pg_advisory_xact_lock(8101)');
  const applicants=(await c.query("SELECT c.* FROM candidates c LEFT JOIN payments p ON p.candidate_id=c.id WHERE p.state='paid' OR c.waived ORDER BY c.applied_at,c.id")).rows;
  const seats=(await c.query('SELECT * FROM seats ORDER BY id')).rows as Seat[];
  const candidates:Candidate[]=applicants.map(c=>({id:c.id,appliedAt:c.applied_at.toISOString(),preferences:c.preferences,ground:c.ground,scribe:c.scribe}));
  const inputHash=hash({candidates,seats}),assignments=allocate(candidates,seats),outputHash=hash([...assignments].map(([candidateId,s])=>[candidateId,s.id]));
  const prior=(await c.query('SELECT * FROM allocation_runs')).rows;if(prior.length){if(prior[0].input_hash!==inputHash)throw new Error('Frozen allocation cohort changed');return;}
  const runId=randomUUID();await c.query('INSERT INTO allocation_runs(id,input_hash,output_hash,policy) VALUES($1,$2,$3,$4)',[runId,inputHash,outputHash,'complete-canonical-augment-v1']);
  const values=[...assignments].map(([candidateId,s])=>({candidate_id:candidateId,seat_id:s.id}));
  await c.query('INSERT INTO allocations SELECT candidate_id,seat_id FROM jsonb_to_recordset($1::jsonb) AS x(candidate_id text,seat_id text)',[JSON.stringify(values)]);
  const byId=new Map(applicants.map(c=>[c.id,c]));
  for(const [candidateId,seat] of assignments){const applicant=byId.get(candidateId)!;await emit(c,'SeatAllocated',{candidateId,seat,allocationId:runId,dob:applicant.dob.toISOString().slice(0,10),photoVersion:applicant.photo_version},job.trace_id);}
  await emit(c,'AllocationClosed',{allocationId:runId,expectedCount:assignments.size,identityDigest:hash([...assignments.keys()].sort())},job.trace_id);
 });
}
declare global {namespace Express {interface Request {traceId:string}}}
