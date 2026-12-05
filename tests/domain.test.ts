import {test} from 'node:test';
import assert from 'node:assert/strict';
import {allocate,feeState,type Candidate,type Seat} from '../src/domain.ts';
function fixture(n:number){
 const candidates:Candidate[]=Array.from({length:n},(_,i)=>({id:`c${i}`,appliedAt:new Date(1700000000000+i*1000).toISOString(),preferences:['north','south','east'],ground:i%3===0,scribe:i%7===0}));
 const seats:Seat[]=Array.from({length:n+10},(_,i)=>({id:`s${String(i).padStart(5,'0')}`,centre:'A',shift:'one',district:'north',ground:true,scribe:true}));return {candidates,seats};
}
test('scenario 2: deterministic allocation with compatible capacity',()=>{
 const {candidates,seats}=fixture(100);const a=allocate(candidates,seats);const b=allocate([...candidates].reverse(),[...seats].reverse());
 assert.deepEqual([...a],[...b]);assert.equal(new Set([...a.values()].map(s=>s.id)).size,100);
 for(const c of candidates){const s=a.get(c.id)!;assert.ok(!c.ground||s.ground);assert.ok(!c.scribe||s.scribe);}
});
test('insufficient capacity aborts, inputs remain untouched',()=>{
 const {candidates,seats}=fixture(20);const before=JSON.stringify({candidates,seats});assert.throws(()=>allocate(candidates,seats.slice(0,3)),/capacity/);assert.equal(JSON.stringify({candidates,seats}),before);
});
test('duplicate identities rejected',()=>{const {candidates,seats}=fixture(2);assert.throws(()=>allocate([candidates[0],candidates[0]],seats),/identity/);});
test('seeded randomized retry/reorder sequences preserve payment and seat invariants',()=>{
 let seed=42;const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/2**32;};
 for(let run=0;run<150;run++){
  const {candidates,seats}=fixture(5+Math.floor(random()*60));const expected=allocate(candidates,seats);let state='pending';let succeeded=false;
  for(let step=0;step<30;step++){
   const event=['pending','success','conflict'][Math.floor(random()*3)];state=feeState(state,event);if(state==='paid')succeeded=true;if(succeeded)assert.equal(state,'paid');
   const shuffled=[...candidates];for(let i=shuffled.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[shuffled[i],shuffled[j]]=[shuffled[j],shuffled[i]];}
   const actual=allocate(shuffled,[...seats].reverse());assert.deepEqual([...actual],[...expected]);assert.equal(new Set([...actual.values()].map(s=>s.id)).size,candidates.length);
  }
 }
});
test('specialized seats and preference priority',()=>{
 const candidates:Candidate[]=[{id:'a',appliedAt:'2026-01-01',preferences:['north','south','east'],ground:false,scribe:false},{id:'b',appliedAt:'2026-01-02',preferences:['north','south','east'],ground:true,scribe:true}];
 const seats:Seat[]=[{id:'s1',centre:'A',shift:'1',district:'north',ground:true,scribe:true},{id:'s2',centre:'A',shift:'1',district:'north',ground:false,scribe:false}];
 assert.equal(allocate(candidates,seats).get('b')!.id,'s1');assert.equal(allocate(candidates,seats).get('a')!.id,'s2');
});

// Independent exhaustive oracle enumerates individual seat assignments. It does
// not use buckets, augmenting paths or any implementation helper.
function feasible(cs:Candidate[],ss:Seat[]):boolean {
 if(!cs.length)return true;const [c,...rest]=cs;
 return ss.some((s,i)=>c.preferences.includes(s.district)&&(!c.ground||s.ground)&&(!c.scribe||s.scribe)&&feasible(rest,ss.filter((_,j)=>j!==i)));
}
test('1000 independent exhaustive matching oracles with binding accessibility and district constraints',()=>{
 let seed=771;const rand=(n:number)=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return (seed>>>8)%n;};
 for(let run=0;run<1000;run++){
  const cs:Candidate[]=Array.from({length:1+rand(6)},(_,i)=>({id:`c${i}`,appliedAt:`2026-01-0${i+1}`,preferences:Array.from({length:3},()=>['a','b','c','d'][rand(4)]),ground:rand(3)===0,scribe:rand(4)===0}));
  const ss:Seat[]=Array.from({length:rand(8)},(_,i)=>({id:`s${i}`,centre:'A',shift:'1',district:['a','b','c','d'][rand(4)],ground:rand(2)===0,scribe:rand(3)===0}));
  const expected=feasible(cs,ss);let actual;try{actual=allocate(cs,ss);}catch(e){assert.equal(expected,false,`false infeasibility seed ${seed}: ${String(e)}`);continue;}
  assert.equal(expected,true);assert.equal(actual.size,cs.length);assert.equal(new Set([...actual.values()].map(s=>s.id)).size,cs.length);
  for(const c of cs){const s=actual.get(c.id)!;assert.ok(c.preferences.includes(s.district)&&(!c.ground||s.ground)&&(!c.scribe||s.scribe));}
  assert.deepEqual([...allocate([...cs].reverse(),[...ss].reverse())],[...actual]);
 }
});
test('review cannot be cleared by automatic success evidence',()=>{assert.equal(feeState('review','success'),'review');assert.equal(feeState('paid','conflict'),'paid');});
