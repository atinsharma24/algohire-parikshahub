import type {PoolClient} from 'pg';
import type express from 'express';
import {z} from 'zod';
import {pool,transaction} from './db.js';
import {admin,HttpError} from './http.js';
import {enqueue,complete,type Job} from './jobs.js';
import {emit} from './events.js';
import {ensureBucket,writeObject} from './storage.js';
import {identityDigest,sha256,revisionMetadata,resultRow,verifySnapshot} from './result-contract.js';
const schedule=z.object({revision:z.number().int().positive(),workflowId:z.uuid(),publishAt:z.iso.datetime().refine(s=>Date.parse(s)%60000===0,'Release must be at a whole UTC minute'),reason:z.string().min(1).max(1000),finalKey:z.literal(true)}).strict();
export function publication(app:express.Express,store:{query:PoolClient['query'];transaction:typeof transaction}={query:pool.query.bind(pool),transaction}){
 app.post('/publications',admin,async(req,res)=>{
  const b=schedule.parse(req.body);
  const result=await store.transaction(async c=>{
   await c.query('SELECT pg_advisory_xact_lock(8113)');
   const old=(await c.query('SELECT * FROM publications WHERE revision=$1',[b.revision])).rows[0];
   if(old){if(old.workflow_id!==b.workflowId||old.publish_at.toISOString()!==new Date(b.publishAt).toISOString()||old.reason!==b.reason)throw new HttpError(409,'Immutable publication conflict');return old;}
   const previous=(await c.query('SELECT p.*,w.key_version FROM publications p JOIN workflows w ON w.id=p.workflow_id ORDER BY revision DESC LIMIT 1')).rows[0];
   if(b.revision!==(previous?.revision||0)+1)throw new HttpError(409,'Publication revisions must be consecutive');
   const w=(await c.query('SELECT w.*,n.digest FROM workflows w JOIN normalisations n ON n.workflow_id=w.id WHERE w.id=$1',[b.workflowId])).rows[0];
   if(!w||w.state!=='ready')throw new HttpError(409,'Complete final-key normalization required');
   if(w.expected.length>10000)throw new HttpError(409,'Local publication is bounded to 10000 candidates');
   if(w.key_version!==(await c.query('SELECT max(version) AS version FROM answer_keys')).rows[0].version)throw new HttpError(409,'Declare the latest registered key final before publication');
   if(previous&&(w.key_version<=previous.key_version||new Date(b.publishAt)<=previous.publish_at))throw new HttpError(409,'Correction requires a newer key and later release time');
   const clock=(await c.query('SELECT COALESCE(frozen_at,clock_timestamp()) AS at FROM business_clock')).rows[0].at;
   if(new Date(b.publishAt)<=clock)throw new HttpError(409,'Release must be scheduled in the future');
   const row=(await c.query('INSERT INTO publications(revision,previous_revision,workflow_id,publish_at,reason) VALUES($1,$2,$3,$4,$5) RETURNING *',[b.revision,previous?.revision||null,b.workflowId,b.publishAt,b.reason])).rows[0];
   await enqueue(c,'publication',String(b.revision),{revision:b.revision},req.traceId);return row;
  });res.status(202).json(result);
 });
 app.get('/publications',admin,async(_req,res)=>res.json((await store.query('SELECT * FROM publications ORDER BY revision')).rows));
}
export async function buildPublicationSnapshot(store:Pick<PoolClient,'query'>,revision:number){
 const p=(await store.query('SELECT p.*,w.key_version,w.expected,w.state,n.parameters,n.results,n.digest FROM publications p JOIN workflows w ON w.id=p.workflow_id JOIN normalisations n ON n.workflow_id=w.id WHERE p.revision=$1',[revision])).rows[0];
 if(!p||p.state!=='ready')throw new Error('Publication prerequisites missing');
 const scores=(await store.query('SELECT s.*,sh.candidate_id FROM scores s JOIN sheets sh ON sh.id=s.sheet_id WHERE workflow_id=$1',[p.workflow_id])).rows;
 const byCandidate=new Map(scores.map(s=>[s.candidate_id,s]));
 if(scores.length!==p.expected.length||p.expected.some((e:any)=>byCandidate.get(e.candidateId)?.sheet_id!==e.sheetId||byCandidate.get(e.candidateId)?.key_version!==p.key_version))throw new Error('Final score manifest mismatch');
 const meta=revisionMetadata.parse({revision:p.revision,previousRevision:p.previous_revision,workflowId:p.workflow_id,keyVersion:p.key_version,normalisationDigest:p.digest,publishAt:p.publish_at.toISOString(),reason:p.reason,count:p.expected.length,identityDigest:identityDigest(p.expected.map((e:any)=>e.candidateId))});
 const results=p.results.map((r:any)=>{const s=byCandidate.get(r.candidateId);if(!s)throw new Error('Missing score lineage');return resultRow.parse({candidateId:r.candidateId,shift:r.shift,sheetId:s.sheet_id,imageDigest:s.image_digest,keyVersion:s.key_version,answerVersion:s.answer_version,scorerVersion:s.scorer_version,quarters:s.quarters,wrong:s.wrong,outcomes:s.outcomes,normalised:r.normalised,rank:r.rank});});
 const bytes=Buffer.from(JSON.stringify({format:1,...meta,results})),hash=sha256(bytes),objectKey=`results/${hash}.json`;
 const event={...meta,objectKey,sha256:hash};verifySnapshot(bytes,event);
 return {bytes,event};
}
export async function publicationJob(job:Job){
 const {bytes,event}=await buildPublicationSnapshot(pool,job.payload.revision);
 const objectKey=event.objectKey;
 await ensureBucket();await writeObject(objectKey,bytes,'application/json');
 // A crash before commit leaves a content-addressed orphan. A retry has identical
 // bytes and event effect; no result becomes public merely by existing in S3.
 await complete(job,async c=>{await emit(c,'ResultPublicationPrepared',event,job.trace_id);});
}
