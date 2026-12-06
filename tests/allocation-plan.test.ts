import {test} from 'node:test';
import assert from 'node:assert/strict';
import {planAllocation,allocationPolicies,type Candidate,type Seat} from '../src/domain.js';
// Independent enumeration includes leaving a candidate unplaced, so it checks
// maximum matching cardinality, not merely complete feasibility.
function maximum(cs:Candidate[],ss:Seat[]):number{
 if(!cs.length)return 0;const [c,...rest]=cs;let best=maximum(rest,ss);
 for(let i=0;i<ss.length;i++){const s=ss[i];if(c.preferences.includes(s.district)&&(!c.ground||s.ground)&&(!c.scribe||s.scribe))best=Math.max(best,1+maximum(rest,ss.filter((_,j)=>i!==j)));}
 return best;
}
function checkWitnesses(cs:Candidate[],ss:Seat[],plan:ReturnType<typeof planAllocation>){
 for(const w of plan.certificates){
  const keys=new Set(w.buckets.map(b=>JSON.stringify([b.district,b.ground,b.scribe])));
  const neighborhood=ss.filter(s=>keys.has(JSON.stringify([s.district,s.ground,s.scribe])));
  assert.equal(w.capacity,neighborhood.length);assert.equal(w.demand,w.candidateIds.length);assert.ok(w.demand>w.capacity);assert.equal(w.shortageAtLeast,w.demand-w.capacity);
  for(const id of w.candidateIds){const c=cs.find(c=>c.id===id)!;assert.ok(c);for(const s of ss)if(c.preferences.includes(s.district)&&(!c.ground||s.ground)&&(!c.scribe||s.scribe))assert.ok(neighborhood.includes(s));}
 }
}
test('1000 independent maximum-cardinality oracles and Hall witnesses for both policies',()=>{
 let seed=3381;const rand=(n:number)=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return (seed>>>8)%n;};
 for(let run=0;run<1000;run++){
  const cs:Candidate[]=Array.from({length:1+rand(6)},(_,i)=>({id:`c${i}`,appliedAt:`t${i}`,preferences:Array.from({length:3},()=>['a','b','c'][rand(3)]),ground:rand(3)===0,scribe:rand(3)===0}));
  const ss:Seat[]=Array.from({length:rand(8)},(_,i)=>({id:`s${i}`,district:['a','b','c'][rand(3)],centre:'X',shift:'1',ground:rand(2)===0,scribe:rand(2)===0}));
  const expected=maximum(cs,ss);
  for(const policy of allocationPolicies){const plan=planAllocation(cs,ss,policy);assert.equal(plan.assignments.size,expected,`case ${run} ${policy}`);assert.equal(plan.unplaced.length,cs.length-expected);assert.equal(new Set([...plan.assignments.values()].map(s=>s.id)).size,expected);
   for(const [id,s] of plan.assignments){const c=cs.find(c=>c.id===id)!;assert.ok(c.preferences.includes(s.district)&&(!c.ground||s.ground)&&(!c.scribe||s.scribe));}
   checkWitnesses(cs,ss,plan);assert.deepEqual(planAllocation([...cs].reverse(),[...ss].reverse(),policy),plan);
  }
 }
});
test('scribe shortage report names district and capability; added capacity closes it',()=>{
 const cs:Candidate[]=['a','b'].map(id=>({id,appliedAt:id,preferences:['north','south','east'],ground:false,scribe:true}));
 const seats:Seat[]=[{id:'s1',district:'north',centre:'X',shift:'1',ground:false,scribe:true}];
 const plan=planAllocation(cs,seats);assert.deepEqual(plan.unplaced.map(c=>c.id),['b']);assert.deepEqual(plan.certificates[0],{buckets:[{district:'north',ground:false,scribe:true,capacity:1}],capacity:1,demand:2,shortageAtLeast:1,candidateIds:['a','b']});
 assert.equal(planAllocation(cs,[...seats,{...seats[0],id:'s2'}]).unplaced.length,0);
});
