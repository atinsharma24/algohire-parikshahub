import {randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {pool,transaction} from './db.js';
import {emit} from './events.js';
export type Job={id:string;kind:string;payload:any;lease_token:string;attempts:number;trace_id:string};
export const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));
export async function enqueue(c:PoolClient,kind:string,key:string,payload:unknown,traceId:string,priority=10){
 const r=await c.query('INSERT INTO jobs(id,kind,effect_key,payload,trace_id,priority) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(kind,effect_key) DO NOTHING RETURNING id',[randomUUID(),kind,key,payload,traceId,priority]);
 if(r.rowCount)await emit(c,'TaskReady',{kind,jobId:r.rows[0].id},traceId);
 return r.rows[0]?.id;
}
export async function claim(kind:string,maxPriority?:number):Promise<Job|undefined>{
 return (await pool.query(`UPDATE jobs SET state='running',attempts=attempts+1,lease_token=$2,lease_until=now()+make_interval(secs=>$3) WHERE id=(SELECT id FROM jobs WHERE kind=$1 AND ($4::integer IS NULL OR priority<=$4) AND available_at<=now() AND (state='pending' OR (state='running' AND lease_until<now())) AND attempts<max_attempts ORDER BY priority,available_at,created_at,id FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *`,[kind,randomUUID(),Number(process.env.LEASE_SECONDS||15),maxPriority??null])).rows[0];
}
export async function complete(job:Job,effect:(c:PoolClient)=>Promise<void>){return transaction(async c=>{
 const valid=await c.query("SELECT id FROM jobs WHERE id=$1 AND lease_token=$2 AND state='running' AND lease_until>now() FOR UPDATE",[job.id,job.lease_token]);
 if(!valid.rowCount)return false;
 await effect(c);await c.query("UPDATE jobs SET state='done',lease_until=NULL,lease_token=NULL WHERE id=$1",[job.id]);return true;
});}
export async function fail(job:Job,error:unknown){await transaction(async c=>{
 const r=await c.query(`UPDATE jobs SET state=CASE WHEN attempts>=max_attempts THEN 'dead' ELSE 'pending' END,available_at=now()+make_interval(secs=>LEAST(30,power(2,attempts)::int)),last_error=$3,lease_token=NULL,lease_until=NULL WHERE id=$1 AND lease_token=$2 RETURNING state`,[job.id,job.lease_token,String(error).slice(0,1000)]);
 if(r.rows[0]?.state==='dead'){await c.query('INSERT INTO alerts VALUES($1,$2,$3) ON CONFLICT(job_id) DO NOTHING',[randomUUID(),job.id,String(error)]);await emit(c,'JobDead',{jobId:job.id,kind:job.kind,reason:String(error)},job.trace_id);}
 });}
// Faults are scoped to this local project's owner DB. Consuming the switch before
// SIGKILL makes a restart safe and gives the runner durable proof of the cut point.
export async function cut(job:Job,point:string){
 const r=await pool.query('UPDATE faults SET remaining=remaining-1,hits=hits+1,last_job=$3 WHERE kind=$1 AND point=$2 AND remaining>0 RETURNING kind',[job.kind,point,job.id]);
 if(r.rowCount){console.error(JSON.stringify({action:'fault.kill',point,jobId:job.id,traceId:job.trace_id}));process.kill(process.pid,'SIGKILL');}
}
export async function work(kind:string,handler:(job:Job)=>Promise<void>,maxPriority?:number){while(true){
 // A repeatedly killed job must become visible as dead rather than remain running forever.
 await transaction(async c=>{const r=await c.query("UPDATE jobs SET state='dead',last_error='lease expired at retry limit',lease_token=NULL,lease_until=NULL WHERE kind=$1 AND ($2::integer IS NULL OR priority<=$2) AND state='running' AND lease_until<now() AND attempts>=max_attempts RETURNING id",[kind,maxPriority??null]);for(const row of r.rows){await c.query('INSERT INTO alerts VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[randomUUID(),row.id,'lease expired at retry limit']);await emit(c,'JobDead',{jobId:row.id,kind},row.id);}});
 const job=await claim(kind,maxPriority);if(!job){await sleep(200);continue;}try{console.log(JSON.stringify({action:'job.claimed',kind,id:job.id,traceId:job.trace_id}));await handler(job);}catch(e){console.error(e);await fail(job,e);}
}}
