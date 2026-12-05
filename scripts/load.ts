// This runner refuses to benchmark a health endpoint as result-day evidence.
// Run after the independent result-serving slice exists and has been verified.
import assert from 'node:assert/strict';
const target=process.env.RESULTS_URL;
if(!target)throw new Error('RESULTS_URL is required. Result-serving is not implemented yet; a health-probe benchmark would not prove result-day capacity.');
const url=new URL(target);assert.ok(/\/results?$/.test(url.pathname),'Target must be an authenticated result lookup endpoint');
const seconds=Number(process.env.SECONDS||10),concurrencies=(process.env.CONCURRENCY||'10,25,50,100').split(',').map(Number);
assert.ok(seconds>0&&seconds<=300&&concurrencies.every(n=>Number.isInteger(n)&&n>0&&n<=1000),'Invalid bounded load parameters');
for(const concurrency of concurrencies){
 const start=performance.now(),end=start+seconds*1000;const latencies:number[]=[];let errors=0,requests=0,next=0;
 await Promise.all(Array.from({length:concurrency},async()=>{while(performance.now()<end){const candidate=next++%12+1,t=performance.now();requests++;
  try{const response=await fetch(target,{headers:{authorization:`Bearer demo-token-${candidate}`},signal:AbortSignal.timeout(5000)});if(!response.ok){errors++;await response.arrayBuffer();}else {const result=await response.json() as {candidateId?:string};if(result.candidateId!==`demo-${candidate}`)errors++;}}catch{errors++;}
  latencies.push(performance.now()-t);
 }}));
 const elapsedMs=performance.now()-start;latencies.sort((a,b)=>a-b);const percentile=(p:number)=>latencies[Math.min(latencies.length-1,Math.floor(latencies.length*p))];
 console.log(JSON.stringify({target,concurrency,requests,errors,errorRate:errors/requests,elapsedMs,rps:requests/(elapsedMs/1000),p50Ms:percentile(.5),p95Ms:percentile(.95),p99Ms:percentile(.99),syntheticCandidateCount:12,scoringStoppedMustBeVerifiedByOperator:true}));
 if(errors)process.exitCode=1;
}
