import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {admissions,credentials,assessment,serving,request,until} from './client.js';
import {identityDigest,sha256} from '../src/result-contract.js';
import {assertAssessmentUnavailable,candidateIds,readScenario12Evidence,validateScenario12Evidence} from './scenario12-evidence.js';

const phase=process.argv[2];
const evidence=process.env.SCENARIO12_EVIDENCE;
const project=process.env.SCENARIO12_PROJECT;
assert.ok(evidence,'Set SCENARIO12_EVIDENCE to a local synthetic evidence file');
assert.ok(project&&/^ph-serving-[a-z0-9][a-z0-9-]*$/.test(project),'Set SCENARIO12_PROJECT to the fresh Compose project');
assert.ok(['prepare','verify-down'].includes(phase),'Use scenario 12 prepare, then stop assessment services, then scenario 12 verify-down');

function fetchResult(path:string,token:string){
 return fetch(serving+path,{headers:{authorization:`Bearer ${token}`},signal:AbortSignal.timeout(5000)});
}
async function assertUnpublished(){
 await Promise.all(candidateIds.map(async(id,index)=>{
  const token=`demo-token-${index+1}`;
  const response=await fetchResult('/result',token);
  assert.equal(response.status,202);
  assert.deepEqual(await response.json(),{candidateId:id,status:'unpublished'});
  assert.deepEqual(await request(serving,'/result/revisions',token),{candidateId:id,revisions:[]});
 }));
}
async function assertPrivate(){
 assert.equal((await fetchResult('/result','invalid')).status,401);
 assert.equal((await fetchResult('/result/revisions','invalid')).status,401);
 for(const route of ['/result','/result/revisions']){
  assert.equal((await fetchResult(route+'?candidateId=demo-2','demo-token-1')).status,400);
  assert.equal((await fetchResult(route+'?revision=1','demo-token-1')).status,400);
 }
}

if(phase==='prepare'){
 const start=performance.now();
 const [state,pubs,projection]=await Promise.all([
  request(assessment,'/admin/state'),request(assessment,'/publications'),request(serving,'/admin/state')
 ]);
 assert.equal(pubs.length,0,'Existing immutable schedule; use a fresh project for timed proof');
 assert.equal(projection.revisions.length,0,'Existing projection; use a fresh project for timed proof');
 const workflow=state.workflows.find((w:any)=>w.key_version===2&&w.state==='ready');
 assert.ok(workflow,'First run the minimum scenarios through key version 2');
 const done=await request(assessment,`/workflows/${workflow.id}`);
 assert.equal(done.scores.length,candidateIds.length);
 const cards=await request(credentials,'/admin/state');
 assert.equal(cards.filter((card:any)=>card.state==='ready').length,candidateIds.length);
 assert.equal((await request(admissions,'/admin/state')).allocations.length,candidateIds.length);

 const before=new Date(Math.max(Date.now(),Date.parse(projection.clock))+60000).toISOString();
 const publishAt=new Date(Math.ceil((Date.parse(before)+120000)/60000)*60000).toISOString();
 await request(serving,'/admin/clock','local-admin',{at:before});
 const body={revision:1,workflowId:workflow.id,publishAt,reason:'Board declares revised key v2 final after complete rescoring',finalKey:true};
 const publication=await request(assessment,'/publications','local-admin',body);
 assert.equal(publication.revision,1);
 assert.equal(publication.publish_at,publishAt);
 assert.deepEqual(await request(assessment,'/publications','local-admin',body),publication,'Scheduling retry must preserve revision');
 const conflict=await fetch(assessment+'/publications',{
  method:'POST',headers:{authorization:'Bearer local-admin','content-type':'application/json'},
  body:JSON.stringify({...body,reason:'silently changed'}),signal:AbortSignal.timeout(5000)
 });
 assert.equal(conflict.status,409);
 const staged=await until(()=>request(serving,'/admin/state'),s=>s.revisions.length===1,'independent result projection');
 const revision=staged.revisions[0];
 assert.equal(revision.revision,1);
 assert.equal(revision.count,candidateIds.length);
 assert.equal(revision.identity_digest,identityDigest(candidateIds));
 assert.equal(revision.workflow_id,workflow.id);
 assert.equal(revision.key_version,2);
 assert.equal(revision.publish_at,publishAt);
 await request(serving,'/admin/clock','local-admin',{at:new Date(Date.parse(publishAt)-1).toISOString()});
 await assertUnpublished();
 await assertPrivate();

 const scores=new Map<string,any>(done.scores.map((score:any)=>[score.sheet_id,score]));
 const expected=done.normalisation.results.map((row:any)=>{
  const score=scores.get(row.sheetId);
  assert.ok(score);
  return {
   candidateId:row.candidateId,shift:row.shift,sheetId:row.sheetId,imageDigest:score.image_digest,
   keyVersion:score.key_version,answerVersion:score.answer_version,scorerVersion:score.scorer_version,
   quarters:score.quarters,wrong:score.wrong,outcomes:score.outcomes,normalised:row.normalised,rank:row.rank,
   revision:1,previousRevision:null,publishAt,reason:body.reason,normalisationDigest:done.normalisation.digest
  };
 });
 const record={
  format:2,project,seed:Number(process.env.SEED||20261205),revision:1,publishAt,expected,
  expectedDigest:sha256(JSON.stringify(expected)),snapshotDigest:revision.snapshot_digest,preparationMs:performance.now()-start
 };
 validateScenario12Evidence(record,project);
 await writeFile(evidence,JSON.stringify(record,null,2)+'\n',{flag:'wx'});
 console.log(JSON.stringify({
  scenario:12,project,phase:'prepared-before-minute',passed:true,revision:1,publishAt,count:candidateIds.length,
  snapshotDigest:record.snapshotDigest,preparationMs:record.preparationMs
 }));
}else{
 const stopState=process.env.SCENARIO12_STOP_STATE;
 assert.ok(stopState,'Set SCENARIO12_STOP_STATE to the retained docker compose ps output');
 const raw=await readFile(stopState,'utf8');
 let rows:any[];
 try{const parsed=JSON.parse(raw);rows=Array.isArray(parsed)?parsed:[parsed];}
 catch{rows=raw.trim().split('\n').map(line=>JSON.parse(line));}
 assert.ok(rows.every(row=>row.Project===project),'Stop-state rows must belong to this Compose project');
 const services=['assessment','assessment-consumer','assessment-relay','ingest-worker','score-worker','normalise-worker','publication-worker'];
 const stopped=services.map(service=>{
  const replicas=rows.filter(row=>row.Service===service);
  assert.ok(replicas.length&&replicas.every(row=>row.State==='exited'),`${service} not proven stopped`);
  return {service,state:'exited',replicas:replicas.length};
 });
 assert.ok(rows.some(row=>row.Service==='serving'&&row.State==='running'),'Serving API is missing from the running project');
 console.log(JSON.stringify({scenario:12,project,phase:'host-stop-evidence',services:stopped,sourceSha256:sha256(raw)}));

 const record=await readScenario12Evidence(evidence,project);
 const expected=new Map(record.expected.map(row=>[row.candidateId,row]));
 await assertAssessmentUnavailable();
 const start=performance.now();
 const state=await request(serving,'/admin/state');
 assert.equal(state.revisions.length,1);
 assert.equal(state.revisions[0].snapshot_digest,record.snapshotDigest);
 assert.equal(Date.parse(state.clock),Date.parse(record.publishAt)-1);
 await assertUnpublished();
 for(const offset of [0,60000]){
  await request(serving,'/admin/clock','local-admin',{at:new Date(Date.parse(record.publishAt)+offset).toISOString()});
  await Promise.all(candidateIds.map(async(id,index)=>{
   const response=await fetchResult('/result',`demo-token-${index+1}`);
   assert.equal(response.status,200);
   assert.deepEqual(await response.json(),expected.get(id));
  }));
 }
 await assertPrivate();
 await Promise.all(candidateIds.map(async(id,index)=>{
  const history=await request(serving,'/result/revisions',`demo-token-${index+1}`);
  assert.deepEqual(history,{candidateId:id,revisions:[expected.get(id)]});
 }));
 const backwards=await fetch(serving+'/admin/clock',{
  method:'POST',headers:{authorization:'Bearer local-admin','content-type':'application/json'},
  body:JSON.stringify({at:new Date(Date.parse(record.publishAt)-1).toISOString()}),signal:AbortSignal.timeout(5000)
 });
 assert.equal(backwards.status,409);
 await assertAssessmentUnavailable();
 console.log(JSON.stringify({
  scenario:12,project,phase:'scoring-api-down-at-and-after-minute',passed:true,revision:1,
  candidates:candidateIds.length,publishedLookupAssertions:candidateIds.length*2,
  elapsedMs:performance.now()-start,expectedDigest:record.expectedDigest
 }));
}
