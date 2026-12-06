import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sha256,verifySnapshot} from '../src/result-contract.js';
import {fixture} from './fixtures/results.js';
function rehash(snapshot:ReturnType<typeof fixture>['snapshot'],event:ReturnType<typeof fixture>['event']){const bytes=Buffer.from(JSON.stringify(snapshot));const digest=sha256(bytes);return {bytes,event:{...event,sha256:digest,objectKey:`results/${digest}.json`}};}
test('publication snapshot preserves only candidate result lineage; SHA and exact manifest validated',()=>{
 const {bytes,event}=fixture(),v=verifySnapshot(bytes,event);assert.equal(v.snapshot.results.length,2);assert.equal(v.snapshot.results[0].quarters,16);
 assert.throws(()=>verifySnapshot(Buffer.from('tampered'),event),/SHA256/);
 assert.throws(()=>verifySnapshot(bytes,{...event,objectKey:`results/${'b'.repeat(64)}.json`}),/content address/);
 assert.throws(()=>verifySnapshot(bytes,{...event,reason:'silently replaced'}),/metadata/);
});
test('partial, duplicate, mixed-key, invalid ranks and chain gaps cannot prepare a result revision',()=>{
 for(const mutate of [
  (s:any)=>s.results.pop(),(s:any)=>s.results[1].candidateId='demo-1',
  (s:any)=>s.results[1].keyVersion=99,(s:any)=>s.results[1].rank=1,
  (s:any)=>s.results[1].rank=3
 ]){const f=fixture();mutate(f.snapshot);const x=rehash(f.snapshot,f.event);assert.throws(()=>verifySnapshot(x.bytes,x.event));}
 const f=fixture(3);f.snapshot.previousRevision=1;f.event.previousRevision=1;const x=rehash(f.snapshot,f.event);assert.throws(()=>verifySnapshot(x.bytes,x.event),/chain gap/);
});
test('snapshot rejects accidental candidate DOB, answers and arbitrary extra details',()=>{
 for(const field of ['dob','answers','photo']){const f=fixture();(f.snapshot.results[0] as any)[field]='private';const x=rehash(f.snapshot,f.event);assert.throws(()=>verifySnapshot(x.bytes,x.event));}
});
