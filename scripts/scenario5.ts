import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {bluePhoto,brownPhoto} from '../tests/fixtures/card-photos.js';
import {credentials,request,until} from './client.js';

type Card = {candidate_id: string; id: string; version: number; state: string; object_key: string};

export async function scenario5() {
 const qr = process.env.QR_URL || 'http://localhost:3005';
 const state = () => request(credentials,'/admin/state') as Promise<Card[]>;
 const candidate = 'demo-1';
 const token = 'demo-token-1';
 const download = () => fetch(`${credentials}/card?download=true`,{headers:{authorization:`Bearer ${token}`},signal:AbortSignal.timeout(10000)});
 const cohort = await until(state,cards => cards.length === 12 && cards.every(card => card.state === 'ready'),'initial cards');
 const previous = cohort.find(card => card.candidate_id === candidate)!;
 const oldDownload = await download();
 assert.equal(oldDownload.status,200);
 const oldBytes = Buffer.from(await oldDownload.arrayBuffer());

 const requestId = randomUUID();
 const photo = previous.version % 2 ? bluePhoto : brownPhoto;
 const replace = async () => {
  const response = await fetch(`${credentials}/photo`,{method:'POST',headers:{
   authorization:`Bearer ${token}`,'content-type':'image/png','idempotency-key':requestId
  },body:Uint8Array.from(photo),signal:AbortSignal.timeout(10000)});
  assert.equal(response.status,202);
  return response.json() as Promise<{cardId: string; version: number}>;
 };
 const start = performance.now();
 const receipt = await replace();
 assert.equal(receipt.version,previous.version+1);
 for (const base of [qr,credentials]) assert.deepEqual(await request(base,`/qr/${previous.id}`),{valid:false});
 assert.deepEqual(await replace(),receipt);
 const current = await until(() => request(credentials,'/card',token),card => card.id === receipt.cardId && card.state === 'ready','urgent card reissue');
 assert.equal(current.version,receipt.version);
 assert.deepEqual(await request(qr,`/qr/${receipt.cardId}`),{valid:true});
 const newDownload = await download();
 assert.equal(newDownload.status,200);
 const bytes = Buffer.from(await newDownload.arrayBuffer());
 assert.equal(bytes.subarray(0,4).toString(),'%PDF');
 assert.notDeepEqual(bytes,oldBytes);
 const updated = await state();
 assert.deepEqual(updated.filter(card => card.candidate_id !== candidate),cohort.filter(card => card.candidate_id !== candidate));
 const ledger = await request(credentials,'/admin/jobs');
 const jobs = ledger.jobs.filter((job: {kind: string; effect_key: string}) => job.kind === 'card' && job.effect_key === `${candidate}:${receipt.version}`);
 assert.equal(jobs.length,1);
 assert.equal(jobs[0].priority,0);
 assert.equal(jobs[0].state,'done');
 return {oldCard:previous.id,newCard:receipt.cardId,version:receipt.version,unchangedCards:11,priority:0,elapsedMs:Math.round(performance.now()-start)};
}
