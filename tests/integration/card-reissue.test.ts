import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {test} from 'node:test';
import express from 'express';
import {decodePDFRawStream,PDFDict,PDFDocument,PDFName,PDFRawStream} from 'pdf-lib';
import {ZodError} from 'zod';
import {cache} from '../../src/cache.js';
import {requestCardReissue} from '../../src/card-reissue.js';
import {cardJob,credentials,publishCard,qrApi} from '../../src/cards.js';
import {owner,pool,transaction} from '../../src/db.js';
import {HttpError} from '../../src/http.js';
import {claim,enqueue} from '../../src/jobs.js';
import {readObject} from '../../src/storage.js';
import {bluePhoto,brownPhoto} from '../fixtures/card-photos.js';

const traceId = 'scenario-5-test';
const seat = {id:'s1',centre:'centre-A',shift:'shift-1',district:'north',ground:false,scribe:false};

async function seedCard(candidateId: string) {
 const id = randomUUID();
 await transaction(async c => {
  await c.query('INSERT INTO card_heads(candidate_id,version) VALUES($1,1)',[candidateId]);
  await c.query('INSERT INTO card_versions(id,candidate_id,version,seat,photo_version) VALUES($1,$2,1,$3,1)',[id,candidateId,seat]);
  await enqueue(c,'card',`${candidateId}:1`,{cardId:id},traceId);
 });
 return id;
}

async function serve(mount: (app: express.Express) => void) {
 const app = express();
 app.use((req,res,next) => {req.traceId=traceId;res.set('Cache-Control','no-store');next();});
 mount(app);
 app.use((err: unknown,_req: express.Request,res: express.Response,_next: express.NextFunction) => {
  res.status(err instanceof HttpError ? err.status : err instanceof ZodError ? 400 : 500).json({error:String(err)});
 });
 const server = app.listen(0,'127.0.0.1');
 await once(server,'listening');
 const address = server.address();
 assert.ok(address && typeof address !== 'string');
 return {
  url:`http://127.0.0.1:${address.port}`,
  close:() => {server.closeAllConnections();return new Promise<void>(resolve => server.close(() => resolve()));}
 };
}

async function killWorkerAfterUpload() {
 const worker = spawn(process.execPath,['--import','tsx','src/main.ts'],{
  env:{...process.env,MODE:'cards-urgent',LEASE_SECONDS:'60'},stdio:['ignore','pipe','pipe']
 });
 let output = '';
 worker.stdout!.on('data',bytes => {output += bytes;});
 worker.stderr!.on('data',bytes => {output += bytes;});
 try {
  const [code,signal] = await once(worker,'close',{signal:AbortSignal.timeout(15000)});
  assert.deepEqual([code,signal],[null,'SIGKILL'],output);
 } finally {
  if (worker.exitCode === null && worker.signalCode === null) worker.kill('SIGTERM');
 }
}

test('scenario 5 on isolated Credentials Postgres, HTTP and private S3',{
 skip:process.env.ISOLATED_CREDENTIALS_TEST !== '1',timeout:60000
},async t => {
 assert.equal(owner,'credentials');
 t.after(() => pool.end());
 assert.equal((await pool.query('SELECT 1 FROM card_heads LIMIT 1')).rowCount,0,'Use a fresh Credentials DB with no other workers');
 assert.equal((await pool.query("SELECT 1 FROM jobs WHERE kind='card' LIMIT 1")).rowCount,0);
 process.env.LEASE_SECONDS = '60';

 const api = await serve(credentials);
 t.after(api.close);
 const qr = await serve(qrApi);
 t.after(qr.close);
 const get = (path = '/card',token = 'demo-token-1') => fetch(api.url+path,{headers:{authorization:`Bearer ${token}`},signal:AbortSignal.timeout(10000)});
 const post = (photo: Buffer,requestId: string,token = 'demo-token-1') => fetch(`${api.url}/photo?candidateId=demo-2&invalidation=atomic`,{
  method:'POST',headers:{authorization:`Bearer ${token}`,'content-type':'image/png','idempotency-key':requestId},
  body:Uint8Array.from(photo),signal:AbortSignal.timeout(10000)
 });
 async function accepted(response: Response) {
  assert.equal(response.status,202,`Expected accepted photo, got ${response.status}`);
  return await response.json() as {cardId: string; version: number};
 }
 async function valid(id: string,wanted: boolean) {
  for (const {url} of [api,qr]) {
   const response = await fetch(`${url}/qr/${id}`,{headers:{'if-none-match':'*'},signal:AbortSignal.timeout(10000)});
   assert.equal(response.status,200);
   assert.equal(response.headers.get('cache-control'),'no-store');
   assert.deepEqual(await response.json(),{valid:wanted});
  }
 }

 const first = await seedCard('demo-1');
 const other = await seedCard('demo-2');
 for (let i=0;i<2;i++) {
  const job = await claim('card');
  assert.ok(job);
  await cardJob(job);
 }
 for (let i=0;i<24;i++) await seedCard(`pending-${i}`);
 const pendingBulk = async () => (await pool.query("SELECT count(*)::int AS count FROM jobs WHERE kind='card' AND priority=10 AND state='pending'")).rows[0].count;
 assert.equal(await pendingBulk(),24);
 assert.equal(await claim('card',0),undefined);
 assert.equal((await fetch(`${qr.url}/card`)).status,404);
 await valid('------------------------------------',false);
 await valid(first,true);

 // Exercise the real cache lookup path with a deterministic Redis double.
 const bytesByKey = new Map<string,Buffer>();
 let reads = 0;
 let pauseHit = false;
 let signalHit!: () => void;
 let releaseHit!: () => void;
 const hitStarted = new Promise<void>(resolve => {signalHit = resolve;});
 const resumeHit = new Promise<void>(resolve => {releaseHit = resolve;});
 t.mock.method(cache,'connect',async () => {});
 t.mock.method(cache,'getBuffer',async (key: string) => {
  reads++;
  if (pauseHit) { signalHit();await resumeHit; }
  return bytesByKey.get(key) ?? null;
 });
 t.mock.method(cache,'set',async (key: string,bytes: Buffer) => {bytesByKey.set(key,bytes);return 'OK';});
 const warm = await get('/card?download=true');
 assert.equal(warm.status,200);
 const oldPdf = Buffer.from(await warm.arrayBuffer());
 assert.deepEqual(bytesByKey.get(`card:${first}:1`),oldPdf);
 assert.equal((await get('/card?download=true','unknown')).status,401);
 assert.equal(reads,1);
 assert.equal((await post(bluePhoto,randomUUID(),'unknown')).status,401);
 assert.equal((await post(bluePhoto,randomUUID(),'demo-token-3')).status,409);

 const requestId = randomUUID();
 // Force a failure after invalidation and enqueue, but before the owner commit.
 await pool.query(`CREATE FUNCTION reject_reissue_fixture() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN RAISE EXCEPTION 'injected acceptance failure'; END; $$;
  CREATE TRIGGER reject_reissue_fixture BEFORE INSERT ON outbox FOR EACH ROW
   WHEN (NEW.type='AdmitCardReissueRequested') EXECUTE FUNCTION reject_reissue_fixture()`);
 try {
  const rejected = await post(bluePhoto,requestId);
  assert.equal(rejected.status,500);
  assert.match(await rejected.text(),/injected acceptance failure/);
  await valid(first,true);
  assert.equal((await pool.query("SELECT 1 FROM jobs WHERE effect_key='demo-1:2'")).rowCount,0);
  assert.equal((await pool.query('SELECT 1 FROM card_reissue_requests WHERE request_id=$1',[requestId])).rowCount,0);
 } finally {
  await pool.query('DROP TRIGGER reject_reissue_fixture ON outbox; DROP FUNCTION reject_reissue_fixture()');
 }

 pauseHit = true;
 const overlappingDownload = get('/card?download=true');
 let replacement;
 try {
  await Promise.race([hitStarted,overlappingDownload.then(() => assert.fail('Expected a paused cache hit'))]);
  const receipts = await Promise.all([post(bluePhoto,requestId),post(bluePhoto,requestId)]);
  replacement = await accepted(receipts[0]);
  assert.deepEqual(await accepted(receipts[1]),replacement);
  assert.equal(replacement.version,2);
  assert.deepEqual(await accepted(await post(bluePhoto,randomUUID())),replacement);
  assert.equal((await post(brownPhoto,requestId)).status,409);
  await valid(first,false);
  await valid(replacement.cardId,false);
  const during = await get('/card?download=true');
  assert.equal(during.status,202);
  assert.deepEqual(await during.json(),{state:'reissuing',version:2});
  assert.equal(reads,2);
  assert.equal((await pool.query("SELECT 1 FROM jobs WHERE effect_key='demo-1:2' AND priority=0")).rowCount,1);
  assert.equal((await pool.query("SELECT 1 FROM outbox WHERE type='AdmitCardRevoked'")).rowCount,1);
 } finally {
  pauseHit = false;
  releaseHit();
  assert.equal((await overlappingDownload).status,409);
 }

 // The reserved process claims the new generation ahead of the 24 queued
 // bulk jobs. It actually exits at the post-upload/pre-commit fault point.
 await pool.query("INSERT INTO faults(kind,point,remaining) VALUES('card','afterUpload',1)");
 await killWorkerAfterUpload();
 const {rows: [killed]} = await pool.query("SELECT j.* FROM jobs j JOIN faults f ON f.last_job=j.id WHERE f.kind='card' AND f.hits=1");
 assert.equal(killed.effect_key,'demo-1:2');
 assert.equal(killed.attempts,1);
 assert.equal(await pendingBulk(),24);
 const orphan = `cards/${replacement.cardId}/v2/${killed.lease_token}.pdf`;
 assert.equal(Buffer.from(await readObject(orphan)).subarray(0,4).toString(),'%PDF');
 await valid(replacement.cardId,false);
 await pool.query("UPDATE jobs SET lease_until=now()-interval '1 second' WHERE id=$1",[killed.id]);
 const retry = await claim('card');
 assert.equal(retry?.id,killed.id);
 assert.notEqual(retry!.lease_token,killed.lease_token);
 assert.equal(await publishCard(killed,orphan),false);
 await cardJob(retry!);
 assert.equal(await publishCard(retry!,orphan),false);
 assert.equal((await pool.query('SELECT 1 FROM card_versions WHERE id=$1 AND object_key=$2',[replacement.cardId,orphan])).rowCount,0);
 assert.equal((await pool.query("SELECT 1 FROM outbox WHERE type='AdmitCardIssued' AND payload->'data'->>'cardId'=$1",[replacement.cardId])).rowCount,1);
 await valid(first,false);
 await valid(replacement.cardId,true);

 const download = await get('/card?download=true');
 assert.equal(download.status,200);
 assert.equal(download.headers.get('cache-control'),'no-store');
 const pdf = await PDFDocument.load(await download.arrayBuffer());
 const objects = pdf.getPage(0).node.Resources()!.lookup(PDFName.of('XObject'),PDFDict);
 const photo = objects.values().map(ref => pdf.context.lookup(ref)).find((image): image is PDFRawStream =>
  image instanceof PDFRawStream && image.dict.get(PDFName.of('Width'))?.toString() === '32' && image.dict.get(PDFName.of('Height'))?.toString() === '40');
 assert.ok(photo);
 assert.deepEqual([...decodePDFRawStream(photo).decode().subarray(0,3)],[222,238,255]);
 const otherCard = await get('/card?candidateId=demo-1','demo-token-2');
 assert.deepEqual(await otherCard.json(),{id:other,version:1,state:'ready'});
 await valid(other,true);

 const newer = await accepted(await post(brownPhoto,randomUUID()));
 const olderWorker = await claim('card',0);
 assert.equal(olderWorker?.payload.cardId,newer.cardId);
 const reprint = await requestCardReissue('demo-1',randomUUID(),{kind:'reprint'},traceId);
 assert.equal(reprint.version,4);
 assert.equal(await publishCard(olderWorker!,orphan),true,'Lease is valid but the generation must not activate');
 await valid(replacement.cardId,false);
 await valid(newer.cardId,false);
 await valid(reprint.cardId,false);
 assert.deepEqual(await accepted(await post(bluePhoto,requestId)),replacement);
 const {rows: versions} = await pool.query(`SELECT version,seat_revision,photo_version,photo_sha256
  FROM card_versions WHERE candidate_id='demo-1' AND version>=3 ORDER BY version`);
 assert.deepEqual(versions[1],{...versions[0],version:4});
 assert.equal(versions[1].seat_revision,1);
 assert.equal(versions[1].photo_version,3);
 const reprintJob = await claim('card',0);
 assert.equal(reprintJob?.payload.cardId,reprint.cardId);
 await cardJob(reprintJob!);

 const atomic = await requestCardReissue('demo-1',randomUUID(),{kind:'reprint'},traceId);
 await valid(reprint.cardId,true);
 await valid(atomic.cardId,false);
 assert.deepEqual(await (await get()).json(),{id:reprint.cardId,version:4,state:'replacement-queued'});
 const atomicJob = await claim('card',0);
 assert.equal(atomicJob?.payload.cardId,atomic.cardId);
 await cardJob(atomicJob!);
 await valid(reprint.cardId,false);
 await valid(atomic.cardId,true);

 // Model the future withdrawal at its owner boundary. This specifically
 // exercises the fence while the worker's generation still matches the head.
 const withdrawn = await requestCardReissue('demo-1',randomUUID(),{kind:'reprint'},traceId);
 const withdrawnJob = await claim('card',0);
 assert.equal(withdrawnJob?.payload.cardId,withdrawn.cardId);
 await pool.query("UPDATE card_heads SET min_valid_version=version+1,active_id=NULL WHERE candidate_id='demo-1'");
 assert.equal(await publishCard(withdrawnJob!,orphan),true);
 await valid(withdrawn.cardId,false);
 await valid(atomic.cardId,false);
 assert.equal((await post(bluePhoto,randomUUID())).status,409);
 await valid(other,true);
 assert.equal(await pendingBulk(),24);
});
