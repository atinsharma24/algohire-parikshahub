import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {z} from 'zod';
import {resultRow,sha256} from '../src/result-contract.js';
import {assessment} from './client.js';

export const candidateIds=Array.from({length:12},(_,index)=>`demo-${index+1}`);
const digest=z.string().regex(/^[a-f0-9]{64}$/);
const publishedResult=resultRow.extend({
 revision:z.literal(1),
 previousRevision:z.null(),
 publishAt:z.iso.datetime(),
 reason:z.string().min(1),
 normalisationDigest:digest
});
const evidenceSchema=z.object({
 format:z.literal(2),
 project:z.string().regex(/^ph-serving-[a-z0-9][a-z0-9-]*$/),
 seed:z.number().int(),
 revision:z.literal(1),
 publishAt:z.iso.datetime(),
 expected:z.array(publishedResult).length(candidateIds.length),
 expectedDigest:digest,
 snapshotDigest:digest,
 preparationMs:z.number().nonnegative()
});

export function validateScenario12Evidence(raw:unknown,project:string){
 const record=evidenceSchema.parse(raw);
 assert.equal(record.project,project,'Evidence belongs to a different Compose project');
 assert.equal(Date.parse(record.publishAt)%60000,0,'Release must be a whole UTC minute');
 // The original expected JSON determines the digest irrespective of schema field order.
 assert.equal(sha256(JSON.stringify((raw as {expected:unknown}).expected)),record.expectedDigest);
 assert.deepEqual(record.expected.map(row=>row.candidateId).sort(),[...candidateIds].sort());
 assert.ok(record.expected.every(row=>row.publishAt===record.publishAt&&row.keyVersion===2));
 return record;
}

export async function readScenario12Evidence(path:string,project:string){
 return validateScenario12Evidence(JSON.parse(await readFile(path,'utf8')),project);
}

export async function assertAssessmentUnavailable(){
 const response=await fetch(assessment+'/health',{
  redirect:'manual',
  signal:AbortSignal.timeout(1500)
 }).catch(()=>null);
 if(response)await response.body?.cancel();
 assert.equal(response,null,'Assessment API still returned an HTTP response during the outage');
}
