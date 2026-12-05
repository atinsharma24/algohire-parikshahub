import {allocate,type Candidate,type Seat} from '../src/domain.js';
import assert from 'node:assert/strict';
const n=Number(process.env.CANDIDATES||10000);
const candidates:Candidate[]=Array.from({length:n},(_,i)=>({id:`c${String(i).padStart(7,'0')}`,appliedAt:new Date(1700000000000+i).toISOString(),preferences:[`d${i%30}`,`d${(i+1)%30}`,`d${(i+2)%30}`],ground:i%4===0,scribe:i%12===0}));
const seats:Seat[]=candidates.map((c,i)=>({id:`s${String(i).padStart(7,'0')}`,centre:`C${i%450}`,shift:`shift-${i%3+1}`,district:c.preferences[0],ground:c.ground,scribe:c.scribe}));
const start=performance.now(),result=allocate(candidates,seats),elapsed=performance.now()-start;
assert.equal(result.size,n);assert.equal(new Set([...result.values()].map(s=>s.id)).size,n);
console.log(JSON.stringify({type:'pure-allocation-benchmark',candidates:n,slots:seats.length,elapsedMs:elapsed,candidatesPerSecond:n/(elapsed/1000),heapUsedBytes:process.memoryUsage().heapUsed,note:'Synthetic feasible pure planner fixture; not DB/end-to-end or result lookup load evidence'}));
