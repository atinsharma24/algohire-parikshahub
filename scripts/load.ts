// Closed-loop, bounded, authenticated real result lookups. Never count a 202
// unpublished response, a health response or another candidate as a success.
import assert from 'node:assert/strict';
import {cpus} from 'node:os';
import {assertAssessmentUnavailable,candidateIds,readScenario12Evidence} from './scenario12-evidence.js';
const target=process.env.RESULTS_URL;
assert.ok(target,'RESULTS_URL is required; use http://serving:3004/result, never /health');
const url=new URL(target);assert.ok(/\/result$/.test(url.pathname)&&!url.search,'Target must be /result without selectors');
const seconds=Number(process.env.LOAD_SECONDS||process.env.SECONDS||10),concurrencies=(process.env.CONCURRENCY||'10,25,50,100').split(',').map(Number);
assert.ok(seconds>0&&seconds<=300&&concurrencies.every(n=>Number.isInteger(n)&&n>0&&n<=1000),'Invalid bounded load parameters');
const scoringDown=process.env.EXPECT_SCORING_DOWN==='1';
const evidencePath=process.env.SCENARIO12_EVIDENCE,project=process.env.SCENARIO12_PROJECT;
if(scoringDown)assert.ok(evidencePath&&project,'Scoring-down load requires validated evidence and its Compose project');
const evidence=evidencePath?await readScenario12Evidence(evidencePath,project||''):null;
const expected=evidence?new Map(evidence.expected.map(row=>[row.candidateId,row])):null;
function validate(result:any,candidate:number){assert.equal(result.candidateId,`demo-${candidate}`);assert.ok(Number.isInteger(result.revision)&&result.revision>0);assert.ok(Number.isInteger(result.rank)&&result.rank>0);assert.ok(Number.isFinite(result.normalised));assert.ok(Number.isInteger(result.quarters));assert.ok(Array.isArray(result.outcomes));if(expected)assert.deepEqual(result,expected.get(result.candidateId));}
if(scoringDown)await assertAssessmentUnavailable();
for(let i=1;i<=candidateIds.length;i++){const r:Response=await fetch(target,{headers:{authorization:`Bearer demo-token-${i}`},signal:AbortSignal.timeout(5000)});assert.equal(r.status,200,'Publish and verify results before measuring load');validate(await r.json(),i);}
for(const concurrency of concurrencies){
 if(scoringDown)await assertAssessmentUnavailable();
 const start=performance.now(),end=start+seconds*1000;const latencies:number[]=[];let errors=0,requests=0,next=0;
 const statuses:Record<string,number>={},failures:Record<string,number>={};
 await Promise.all(Array.from({length:concurrency},async()=>{while(performance.now()<end){const candidate=next++%candidateIds.length+1,t=performance.now();requests++;
  try{const response=await fetch(target,{headers:{authorization:`Bearer demo-token-${candidate}`},signal:AbortSignal.timeout(5000)});statuses[response.status]=(statuses[response.status]||0)+1;
   if(response.status!==200){await response.arrayBuffer();throw new Error('HTTP '+response.status);}validate(await response.json(),candidate);
  }catch(e){errors++;const kind=e instanceof assert.AssertionError?'invalid-result':e instanceof Error?e.name+': '+e.message:'unknown';failures[kind]=(failures[kind]||0)+1;}
  latencies.push(performance.now()-t);
 }}));
 const elapsedMs=performance.now()-start;latencies.sort((a,b)=>a-b);const percentile=(p:number)=>latencies[Math.max(0,Math.ceil(latencies.length*p)-1)];
 assert.ok(requests>0,'Load stage completed without making any requests');
 if(scoringDown)await assertAssessmentUnavailable();
 console.log(JSON.stringify({target,model:'closed-loop',concurrency,requests,successes:requests-errors,errors,statuses,failures,errorRate:errors/requests,elapsedMs,rps:requests/(elapsedMs/1000),successfulRps:(requests-errors)/(elapsedMs/1000),p50Ms:percentile(.5),p95Ms:percentile(.95),p99Ms:percentile(.99),maxMs:latencies.at(-1),syntheticCandidateCount:candidateIds.length,scoringApiUnavailable:scoringDown,workerStopStateRequiresHostEvidence:true,node:process.version,cpuCount:cpus().length,note:'Small warm dataset; client and services share local resources.'}));
 if(errors)process.exitCode=1;
}
