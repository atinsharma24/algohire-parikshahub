import type {PoolClient} from 'pg';
import type express from 'express';
import {pool} from './db.js';
import {admin,subject,HttpError} from './http.js';
import {complete,type Job} from './jobs.js';
import {emit} from './events.js';
import {readPdf} from './storage.js';
import {preparedResult,verifySnapshot} from './result-contract.js';
// One statement chooses one complete revision for all identities using only the
// serving owner DB. No upstream service, broker, cache or object read on lookups.
export const currentResultSql=`WITH active AS (
 SELECT r.* FROM result_revisions r,business_clock c
 WHERE r.publish_at<=COALESCE(c.frozen_at,statement_timestamp())
 ORDER BY r.revision DESC LIMIT 1
) SELECT a.revision,a.previous_revision,a.publish_at,a.reason,a.key_version,
 a.normalisation_digest,c.result FROM active a
 JOIN candidate_results c ON c.revision=a.revision AND c.candidate_id=$1`;
export function serving(app:express.Express,store:Pick<PoolClient,'query'>=pool){
 app.get('/result',async(req,res)=>{
  const id=subject(req);if(Object.keys(req.query).length)throw new HttpError(400,'Candidate identity and revision cannot be supplied');
  const row=(await store.query(currentResultSql,[id])).rows[0];
  if(!row){res.status(202).json({candidateId:id,status:'unpublished'});return;}
  res.json({...row.result,revision:row.revision,previousRevision:row.previous_revision,publishAt:row.publish_at,reason:row.reason,normalisationDigest:row.normalisation_digest});
 });
 app.get('/result/revisions',async(req,res)=>{
  const id=subject(req);if(Object.keys(req.query).length)throw new HttpError(400,'Candidate identity and revision cannot be supplied');
  const rows=(await store.query(`SELECT r.revision,r.previous_revision,r.reason,r.publish_at,r.normalisation_digest,c.result
   FROM result_revisions r JOIN candidate_results c ON c.revision=r.revision AND c.candidate_id=$1
   CROSS JOIN business_clock b WHERE r.publish_at<=COALESCE(b.frozen_at,statement_timestamp()) ORDER BY r.revision`,[id])).rows;
  res.json({candidateId:id,revisions:rows.map(r=>({...r.result,revision:r.revision,previousRevision:r.previous_revision,reason:r.reason,publishAt:r.publish_at,normalisationDigest:r.normalisation_digest}))});
 });
 app.get('/admin/state',admin,async(_req,res)=>res.json({revisions:(await store.query('SELECT revision,previous_revision,workflow_id,key_version,publish_at,reason,count,identity_digest,snapshot_digest,prepared_at FROM result_revisions ORDER BY revision')).rows,clock:(await store.query('SELECT COALESCE(frozen_at,clock_timestamp()) AS at FROM business_clock')).rows[0].at}));
}
export async function projectionJob(job:Job){
 const event=preparedResult.parse(job.payload);
 const {snapshot}=verifySnapshot(await readPdf(event.objectKey),event);
 await complete(job,async c=>stageProjection(c,event,snapshot,job.trace_id));
}
export async function stageProjection(c:PoolClient,event:ReturnType<typeof preparedResult.parse>,snapshot:ReturnType<typeof verifySnapshot>['snapshot'],traceId:string){
  // Serialize concurrent imports (including business duplicates with new event IDs).
  await c.query('SELECT pg_advisory_xact_lock(8114)');
  const prior=(await c.query('SELECT * FROM result_revisions WHERE revision=$1',[event.revision])).rows[0];
  if(prior){if(prior.snapshot_digest!==event.sha256)throw new Error('Immutable serving revision conflict');return;}
  const previous=event.previousRevision===null?null:(await c.query('SELECT * FROM result_revisions WHERE revision=$1',[event.previousRevision])).rows[0];
  if(event.previousRevision!==null&&!previous)throw new Error('Previous revision not prepared yet');
  if(previous&&(previous.identity_digest!==event.identityDigest||previous.count!==event.count||previous.publish_at>=new Date(event.publishAt)||previous.key_version>=event.keyVersion))throw new Error('Revision cohort/order conflict');
  // Lock the clock against test-time changes during staging. Late preparation
  // fails closed. Missed-schedule recovery is intentionally not implemented.
  const at=(await c.query('SELECT COALESCE(frozen_at,clock_timestamp()) AS at FROM business_clock FOR UPDATE')).rows[0].at;
  if(new Date(event.publishAt)<=at)throw new Error('Missed publication minute; refusing late activation');
  await c.query(`INSERT INTO result_revisions(revision,previous_revision,workflow_id,key_version,publish_at,reason,count,identity_digest,normalisation_digest,snapshot_digest,object_key)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,[event.revision,event.previousRevision,event.workflowId,event.keyVersion,event.publishAt,event.reason,event.count,event.identityDigest,event.normalisationDigest,event.sha256,event.objectKey]);
  await c.query(`INSERT INTO candidate_results(revision,candidate_id,result)
   SELECT $1,x->>'candidateId',x FROM jsonb_array_elements($2::jsonb) x`,[event.revision,JSON.stringify(snapshot.results)]);
  await emit(c,'ResultProjectionPrepared',{revision:event.revision,sha256:event.sha256,count:event.count,publishAt:event.publishAt},traceId);
}
