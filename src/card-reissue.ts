import {randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {pool,transaction} from './db.js';
import type {Seat} from './domain.js';
import {emit} from './events.js';
import {HttpError} from './http.js';
import {enqueue} from './jobs.js';
import {ensureBucket,writeObject} from './storage.js';

export const urgentCardPriority = 0;
type Change = {kind: 'photo'; bytes: Buffer; sha256: string} | {kind: 'reprint'};
type Receipt = {cardId: string; version: number};
type Head = {version: number; min_valid_version: number; active_id: string | null};
type Inputs = {
 seat: Seat; seat_revision: number;
 photo_version: number; photo_key: string | null; photo_sha256: string | null;
};

async function recordedRequest(c: Pick<PoolClient,'query'>, candidateId: string, requestId: string, change: Change) {
 const {rows: [prior]} = await c.query<Receipt & {kind: string; photo_sha256: string | null}>(`
  SELECT v.id AS "cardId", v.version, r.kind, v.photo_sha256
  FROM card_reissue_requests r JOIN card_versions v USING(candidate_id, version)
  WHERE r.candidate_id=$1 AND r.request_id=$2`,[candidateId,requestId]);
 if (!prior) return;
 if (prior.kind !== change.kind || (change.kind === 'photo' && prior.photo_sha256 !== change.sha256)) {
  throw new HttpError(409, 'Idempotency-Key is already bound to another card request');
 }
 return {cardId: prior.cardId, version: prior.version};
}

// Owner transition for a caller holding the candidate's head lock. All inputs
// are the requested snapshot, including the independent photo and seat counters.
async function queueCardVersion(c: PoolClient,candidateId: string,head: Head,next: Inputs,cause: Change['kind'],traceId: string) {
 const immediate = cause === 'photo';
 const version = head.version + 1;
 const cardId = randomUUID();
 await c.query(`INSERT INTO card_versions(id,candidate_id,version,seat,seat_revision,photo_version,photo_key,photo_sha256)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,[cardId,candidateId,version,next.seat,next.seat_revision,
   next.photo_version,next.photo_key,next.photo_sha256]);
 await c.query('UPDATE card_heads SET version=$2,active_id=$3,min_valid_version=$4 WHERE candidate_id=$1',
  [candidateId,version,immediate ? null : head.active_id,immediate ? version : head.min_valid_version]);
 await enqueue(c,'card',`${candidateId}:${version}`,{cardId},traceId,urgentCardPriority);
 await emit(c,'AdmitCardReissueRequested',{candidateId,cardId,version,cause,invalidation:immediate ? 'immediate' : 'atomic'},traceId);
 if (immediate && head.active_id) {
  await emit(c,'AdmitCardRevoked',{candidateId,cardId:head.active_id,minValidVersion:version,cause},traceId);
 }
 return {cardId,version};
}

export async function requestCardReissue(candidateId: string, requestId: string, change: Change, traceId: string): Promise<Receipt> {
 const prior = await recordedRequest(pool,candidateId,requestId,change);
 if (prior) return prior;

 let photoKey: string | null = null;
 if (change.kind === 'photo') {
  // Prewrite immutable bytes. Acceptance is the owner commit below, so a crash
  // before it can leave an unreferenced object but cannot revoke a valid card.
  const eligible = await pool.query('SELECT 1 FROM card_heads WHERE candidate_id=$1 AND min_valid_version<=version',[candidateId]);
  if (!eligible.rowCount) throw new HttpError(409, 'A current seat assignment is required');
  // Separate attempts cannot truncate an object already selected by a commit,
  // even in the local filesystem-backed storage simulator.
  photoKey = `photos/${candidateId}/${change.sha256}/${randomUUID()}.png`;
  await ensureBucket();
  await writeObject(photoKey,change.bytes,'image/png');
 }

 return transaction(async c => {
  const {rows: [head]} = await c.query<Head>('SELECT * FROM card_heads WHERE candidate_id=$1 FOR UPDATE',[candidateId]);
  const replay = await recordedRequest(c,candidateId,requestId,change);
  if (replay) return replay;
  // A fence above the requested version represents a withdrawal without a new
  // seat. A photo change or reprint must never copy that withdrawn seat.
  if (!head || head.min_valid_version > head.version) throw new HttpError(409, 'A current seat assignment is required');
  const {rows: [latest]} = await c.query<Inputs & {id: string}>(`
   SELECT id,seat,seat_revision,photo_version,photo_key,photo_sha256
   FROM card_versions WHERE candidate_id=$1 AND version=$2`,[candidateId,head.version]);
  if (!latest) throw new Error('Missing current card inputs');

  let receipt = {cardId: latest.id, version: head.version};
  if (change.kind === 'reprint') {
   receipt = await queueCardVersion(c,candidateId,head,latest,change.kind,traceId);
  } else if (change.sha256 !== latest.photo_sha256) {
   receipt = await queueCardVersion(c,candidateId,head,{
    ...latest,photo_version:latest.photo_version+1,photo_key:photoKey,photo_sha256:change.sha256
   },change.kind,traceId);
  }
  await c.query('INSERT INTO card_reissue_requests(candidate_id,request_id,kind,version) VALUES($1,$2,$3,$4)',
   [candidateId,requestId,change.kind,receipt.version]);
  return receipt;
 });
}
