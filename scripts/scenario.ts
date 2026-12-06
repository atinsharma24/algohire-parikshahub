if(process.argv[2]==='13'){process.argv.splice(2,1);await import('./scenario13.js');process.exit(0);}
// Scenario 12 has two host-coordinated phases so outage evidence is real.
if(process.argv[2]==='12'){process.argv.splice(2,1);await import('./scenario12.js');process.exit(0);}
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {admissions,credentials,assessment,gateway,request,until} from './client.js';
import {scanImage} from '../src/assessment.js';
import {interruptUpload} from './upload-interruption.js';
// No Docker socket or host CLI: workers SIGKILL themselves at an armed durable
// cut point, and Compose restarts them. Every cut is checked through owner APIs.
const selected=process.argv[2]||'all';
if(!['all','1','2','4','5','7','10','11','16'].includes(selected))throw new Error('Supported: all, 1, 2, 4, 5, 7, 10, 11, 16');
const seed=Number(process.env.SEED||20261205);let rng=seed>>>0;
function random(){rng=(Math.imul(rng,1664525)+1013904223)>>>0;return rng;}
const output:any[]=[];
async function step(n:number,fn:()=>Promise<unknown>){const t=performance.now();const result=await fn();const line={scenario:n,seed,passed:true,elapsedMs:Math.round(performance.now()-t),result};output.push(line);console.log(JSON.stringify(line));}
async function pay(){
 await request(admissions,'/payments','demo-token-1',{timeout:true});
 await request(gateway,`/callbacks/${encodeURIComponent('exam-fee:demo-1')}`,'local-internal',{});
 await until(()=>request(admissions,'/admin/state'),s=>s.payments.some((p:any)=>p.candidate_id==='demo-1'&&p.state==='paid'),'duplicate callbacks');
 await request(gateway,'/advance-hour','local-internal',{});
 await until(()=>request(gateway,'/ledger','local-internal'),s=>s.callbacks.length>=3&&s.callbacks.every((x:any)=>x.delivered),'hour-late callback');
 for(let i=1;i<=12;i++)await request(admissions,'/payments',`demo-token-${i}`,{});
 await request(admissions,'/payments/reconcile','local-internal',{});
 const ledger=await request(gateway,'/ledger','local-internal');assert.equal(ledger.charges.length,12);assert.equal(new Set(ledger.charges.map((x:any)=>x.idempotency_key)).size,12);
 return {providerCharges:ledger.charges.length,lateCallbacks:ledger.callbacks.filter((x:any)=>x.delivered).length};
}
async function allocate(){
 await request(admissions,'/allocate','local-admin',{});
 const state=await until(()=>request(admissions,'/admin/state'),s=>s.allocations.length===12,'allocation');
 const again=await request(admissions,'/allocate/verify','local-admin',{});assert.ok(again.jobId);
 const checked=await until(()=>request(admissions,'/admin/state'),s=>s.verifications.some((v:any)=>v.job_id===again.jobId),'allocation verification');
 const verification=checked.verifications.find((v:any)=>v.job_id===again.jobId);assert.equal(verification.matches,true);assert.deepEqual(checked.allocations,state.allocations);assert.equal(new Set(state.allocations.map((a:any)=>a.seat_id)).size,12);
 await until(()=>request(assessment,'/admin/state'),s=>s.roster.length===12&&s.manifests.length===1,'roster event delivery');
 return {allocated:state.allocations.length,inputHash:state.runs[0].input_hash,outputHash:state.runs[0].output_hash,verification};
}
async function cards(){
 const state=await until(()=>request(credentials,'/admin/state'),s=>s.length===12&&s.every((c:any)=>c.state==='ready'),'card lease recovery');
 assert.equal(new Set(state.map((c:any)=>c.id)).size,12);
 const jobs=await request(credentials,'/admin/jobs');const fault=jobs.faults.find((f:any)=>f.kind==='card');assert.ok(fault?.hits===1,'No synchronized card crash was observed; use a fresh project namespace for fault scenarios');assert.ok(jobs.jobs.find((j:any)=>j.id===fault.last_job)?.attempts>=2,'Killed card lease was not reclaimed');
 for(let i=1;i<=12;i++){const r=await fetch(`${credentials}/card?download=true`,{headers:{authorization:`Bearer demo-token-${i}`}});assert.equal(r.status,200);assert.equal(Buffer.from(await r.arrayBuffer()).subarray(0,4).toString(),'%PDF');const card=state.find((c:any)=>c.candidate_id===`demo-${i}`);assert.deepEqual(await request(credentials,`/qr/${card.id}`),{valid:true});}
 assert.equal((await fetch(`${credentials}/card`)).status,401);
 return {cards:state.length,crashedJob:fault.last_job,attempts:jobs.jobs.find((j:any)=>j.id===fault.last_job).attempts};
}
let fixtures:any[]=[];
async function uploads(){
 const roster=(await request(assessment,'/admin/state')).roster;
 fixtures=roster.map((r:any)=>{const answers=Array.from({length:6},()=>['A','B','C','D',null][random()%5]);const bytes=scanImage(answers,selected==='16'&&r.candidate_id==='demo-9');return {sheetId:`exam-2026-${r.candidate_id}-${r.shift}`,candidateId:r.candidate_id,shift:r.shift,answers,bytes,sha256:createHash('sha256').update(bytes).digest('hex')};});
 const manifest=fixtures.map(({bytes,answers,...entry})=>entry);
 const session='hub-a-seed-'+seed;await request(assessment,'/uploads','local-internal',{sessionId:session,hub:'hub-a',manifest});
 const put=async(sessionId:string,f:any,bytes=f.bytes)=>fetch(`${assessment}/uploads/${sessionId}/${f.sheetId}`,{method:'PUT',headers:{authorization:'Bearer local-internal','content-type':'application/octet-stream'},body:bytes,signal:AbortSignal.timeout(10000)});
 const putFull=async(sessionId:string,f:any)=>{const r=await put(sessionId,f);assert.equal(r.status,200,await r.text());};
 // Persist exactly half the batch, then lose the uploader's local progress.
 for(const f of fixtures.slice(0,6))await putFull(session,f);
 const partial=await request(assessment,`/uploads/${session}`,'local-internal');assert.ok([0,6].includes(partial.missing.length),'Unexpected resumable prefix');
 let interruptedImage=null;
 if(partial.missing.length){
  const f=fixtures.find(f=>f.sheetId===partial.missing[0].sheetId);
  const bytesSent=await interruptUpload(new URL(`${assessment}/uploads/${session}/${f.sheetId}`),'local-internal',f.bytes);
  assert.deepEqual(await request(assessment,`/uploads/${session}`,'local-internal'),partial);
  const short=await put(session,f,f.bytes.subarray(0,bytesSent));assert.equal(short.status,422,await short.text());
  assert.deepEqual(await request(assessment,`/uploads/${session}`,'local-internal'),partial);
  const state=await request(assessment,'/admin/state');
  assert.ok(!state.sheets.some((s:any)=>s.id===f.sheetId),'Interrupted image created a sheet before a full retry');
  interruptedImage={sheetId:f.sheetId,declaredBytes:f.bytes.length,bytesSent,shortBodyStatus:422};
 }
 for(const missing of partial.missing)await putFull(session,fixtures.find(f=>f.sheetId===missing.sheetId));
 const duplicate='hub-b-seed-'+seed;await request(assessment,'/uploads','local-internal',{sessionId:duplicate,hub:'hub-b',manifest});for(let repeat=0;repeat<2;repeat++)for(const f of fixtures)await putFull(duplicate,f);
 // A different image for the same logical sheet is a durable conflict, not a replacement.
 const changed=[...fixtures[0].answers];changed[0]=changed[0]==='A'?'B':'A';const conflict=scanImage(changed);const conflictDigest=createHash('sha256').update(conflict).digest('hex');await request(assessment,'/uploads','local-internal',{sessionId:`conflict-${seed}`,hub:'hub-b',manifest:[{...manifest[0],sha256:conflictDigest}]});
 const cr=await fetch(`${assessment}/uploads/conflict-${seed}/${fixtures[0].sheetId}`,{method:'PUT',headers:{authorization:'Bearer local-internal','content-type':'application/octet-stream'},body:conflict});assert.equal(cr.status,409);
 const state=await until(()=>request(assessment,'/admin/state'),s=>s.sheets.length===12&&s.sheets.every((x:any)=>x.state==='ready'||(selected==='16'&&x.candidate_id==='demo-9'&&x.state==='quarantined')),'image ingestion');assert.equal(state.conflicts.length,1);assert.equal((await request(assessment,`/uploads/${session}`,'local-internal')).missing.length,0);
 assert.equal((await request(assessment,`/uploads/${duplicate}`,'local-internal')).received,fixtures.length);
 return {sheets:state.sheets.length,resumed:partial.missing.length,interruptedImage,duplicateBatches:2,conflicts:state.conflicts.length};
}
function reference(answers:(string|null)[],key:any[]){let q=0,w=0;for(let i=0;i<key.length;i++){if(key[i].dropped)q+=4;else if(answers[i]!==null){if(key[i].accepted.indexOf(answers[i])>=0)q+=4;else {q--;w++;}}}return {q,w};}
async function scoring(){
 const state=await request(assessment,'/admin/state');if(!fixtures.length)fixtures=state.sheets.map((s:any)=>({sheetId:s.id,candidateId:s.candidate_id,shift:s.shift,answers:s.answers}));
 const shifts=[...new Set(fixtures.map(f=>f.shift))] as string[];
 const first=Object.fromEntries(shifts.map(s=>[s,Array.from({length:6},()=>({accepted:['A'],dropped:false}))]));const revised=Object.fromEntries(shifts.map(s=>[s,[{accepted:['B'],dropped:false},{accepted:['C'],dropped:false},{accepted:['D','A'],dropped:false},{accepted:[],dropped:true},{accepted:['A'],dropped:false},{accepted:['A'],dropped:false}]]));
 let previous:any;
 for(const [version,key] of [[1,first],[2,revised]] as const){
  await request(assessment,'/keys','local-admin',{version,content:key,reason:version===1?'Provisional key':'Three answers revised and question 4 dropped'});
  if(version===2&&['all','11'].includes(selected))await request(assessment,'/admin/faults','local-admin',{kind:'score',point:'afterCompute',remaining:1});
  const w=await request(assessment,'/workflows','local-admin',{keyVersion:version,reason:version===1?'Initial calculation':'Revised key calculation'});
  const done=await until(()=>request(assessment,`/workflows/${w.id}`),s=>s.state==='ready','complete scoring revision');assert.equal(done.scores.length,12);
  const oracle=fixtures.map(f=>({...f,...reference(f.answers,key[f.shift])}));
  for(const row of done.scores){const ref=oracle.find(f=>f.sheetId===row.sheet_id)!;assert.equal(row.quarters,ref.q);assert.equal(row.wrong,ref.w);assert.equal(row.key_version,version);}
  // Independent population arithmetic, not the production scorer/normalizer.
  const values=oracle.map(r=>r.q/4),mean=values.reduce((a,b)=>a+b,0)/values.length,sd=Math.sqrt(values.reduce((a,b)=>a+(b-mean)**2,0)/values.length);
  for(const result of done.normalisation.results){const ref=oracle.find(f=>f.candidateId===result.candidateId)!;const shift=oracle.filter(f=>f.shift===ref.shift).map(f=>f.q/4);const m=shift.reduce((a,b)=>a+b,0)/shift.length,s=Math.sqrt(shift.reduce((a,b)=>a+(b-m)**2,0)/shift.length);const expected=s===0?mean:(ref.q/4-m)/s*sd+mean;assert.ok(Math.abs(result.normalised-expected)<=0.00501);}
  if(version===2){assert.equal(previous.scores.length,done.scores.length);assert.notEqual(previous.normalisation.digest,done.normalisation.digest);}
  previous=done;
 }
 return {versions:2,scoresPerVersion:12,normalisationDigest:previous.normalisation.digest};
}
// Dependencies are intentional: individual scenarios establish their prerequisites.
if(['all','4'].includes(selected))await request(credentials,'/admin/faults','local-admin',{kind:'card',point:'afterUpload',remaining:1});
await step(1,pay);
if(selected!=='1')await step(2,allocate);
if(['all','4'].includes(selected))await step(4,cards);
if(selected==='5')await step(5,(await import('./scenario5.js')).scenario5);
if(['all','7','10','11','16'].includes(selected))await step(7,uploads);
if(['all','10','11'].includes(selected))await step(10,scoring);
if(['all','11'].includes(selected)){
 const jobs=await request(assessment,'/admin/jobs'),fault=jobs.faults.find((f:any)=>f.kind==='score');
 assert.equal(fault?.hits,1);assert.ok(jobs.jobs.find((j:any)=>j.id===fault.last_job)?.attempts>=2);
 const line={scenario:11,passed:true,crashedJob:fault.last_job,seed};
 output.push(line);console.log(JSON.stringify(line));
}


if(selected==='16')await step(16,async()=>{
 const state=await request(assessment,'/admin/state');assert.equal(state.sheets.filter((s:any)=>s.state==='quarantined').length,1);assert.equal(state.sheets.filter((s:any)=>s.state==='ready').length,11);
 const content=Object.fromEntries([...new Set(state.roster.map((r:any)=>r.shift))].map(s=>[s,Array.from({length:6},()=>({accepted:['A'],dropped:false}))]));
 await request(assessment,'/keys','local-admin',{version:16,content,reason:'Poison isolation test'});
 const w=await request(assessment,'/workflows','local-admin',{keyVersion:16,reason:'Required corrupt image blocks completion'});
 const blocked=await until(()=>request(assessment,`/workflows/${w.id}`),s=>s.state==='blocked','poison prerequisite barrier');assert.equal(blocked.scores.length,11);assert.equal(blocked.normalisation,null);
 const jobs=await request(assessment,'/admin/jobs');assert.ok(jobs.alerts.some((a:any)=>a.reason.includes('Corrupt PGM')));return {quarantined:1,followingScored:11,workflow:'blocked',alerts:jobs.alerts.length};
});

console.log(JSON.stringify({passed:true,scenarios:output.map(s=>s.scenario),seed,note:'Scaled-down synthetic cohort; no 900k throughput claim'}));
