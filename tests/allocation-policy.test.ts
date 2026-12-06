import {test} from 'node:test';
import assert from 'node:assert/strict';
import {allocate,type Candidate,type Seat} from '../src/domain.js';
import {allocateReference} from './reference/allocation-v1.js';
export function contendedFixtures(){
 let seed=92871;const rand=(n:number)=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return (seed>>>8)%n;};
 return Array.from({length:2000},()=>{
 const candidates:Candidate[]=Array.from({length:4+rand(20)},(_,i)=>({id:`c${i}`,appliedAt:`2026-${String(i).padStart(3,'0')}`,preferences:['a',...(['b','c','d'].slice(rand(3))), 'b','c'].slice(0,3),ground:rand(4)===0,scribe:rand(7)===0}));
 // Scarce popular a forces contention; later preferences may have free capacity.
 const seats:Seat[]=Array.from({length:3+rand(27)},(_,i)=>({id:`s${String(i).padStart(3,'0')}`,centre:'X',shift:'1',district:i<2?'a':['b','c','d'][rand(3)],ground:rand(2)===0,scribe:rand(4)===0}));
 return {candidates,seats};
 });
}
test('2000 seeded contended fixtures exactly match frozen v1, including failure',()=>{
 for(const [i,{candidates,seats}] of contendedFixtures().entries()){
 let expected;try{expected=allocateReference(candidates,seats);}catch{assert.throws(()=>allocate(candidates,seats,'complete-canonical-augment-v1'),/capacity/,`fixture ${i}`);continue;}
 assert.deepEqual([...allocate(candidates,seats,'complete-canonical-augment-v1')],[...expected],`fixture ${i}`);
 }
});

test('v2 moves latest applicant first: N x2, S x1 counterexample',()=>{
 const candidates:Candidate[]=['A','B','C'].map((id,i)=>({id,appliedAt:`2026-01-0${i+1}`,preferences:i===2?['N','E','W']:['N','S','E'],ground:false,scribe:false}));
 const seats:Seat[]=['N','N','S'].map((district,i)=>({id:`s${i}`,centre:'X',shift:'1',district,ground:false,scribe:false}));
 assert.equal(allocate(candidates,seats,'complete-canonical-augment-v1').get('A')!.district,'S');
 const v2=allocate(candidates,seats);assert.equal(v2.get('A')!.district,'N');assert.equal(v2.get('B')!.district,'S');assert.equal(v2.get('C')!.district,'N');
 assert.deepEqual([...allocate([...candidates].reverse(),[...seats].reverse())],[...v2]);
});
test('v2 deterministic across 2000 contended fixtures',()=>{
 for(const {candidates,seats} of contendedFixtures()){
 let a;try{a=allocate(candidates,seats);}catch{assert.throws(()=>allocate([...candidates].reverse(),[...seats].reverse()),/capacity/);continue;}
 assert.deepEqual([...allocate([...candidates].reverse(),[...seats].reverse())],[...a]);
 }
});
