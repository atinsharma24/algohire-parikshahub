import express from 'express';
import {PDFDocument,StandardFonts} from 'pdf-lib';
import QRCode from 'qrcode';
import {z} from 'zod';
import {pool} from './db.js';
import type {Seat} from './domain.js';
import {ensureBucket,writePdf,readObject} from './storage.js';
import {complete,cut,type Job} from './jobs.js';
import {emit} from './events.js';
import {admin,HttpError,subject} from './http.js';
import {cachedBytes} from './cache.js';
import {decodeCardPhoto,maxPhotoBytes,photoDigest} from './card-photo.js';
import {requestCardReissue} from './card-reissue.js';

// Shared by the candidate API and standalone QR process. Both consult the same
// owner state and ignore old PDF objects and Redis when determining validity.
const currentCard = `JOIN card_versions c ON c.id=h.active_id AND c.candidate_id=h.candidate_id
 AND c.version>=h.min_valid_version AND c.object_key IS NOT NULL`;

export async function publishCard(job: Job,key: string) {
 return complete(job,async c => {
  const {rows: [active]} = await c.query<{candidate_id: string; version: number}>(`
   UPDATE card_heads h SET active_id=v.id,min_valid_version=v.version
   FROM card_versions v WHERE v.id=$1 AND v.candidate_id=h.candidate_id
    AND v.version=h.version AND v.version>=h.min_valid_version
   RETURNING h.candidate_id,h.version`,[job.payload.cardId]);
  if (!active) return;
  await c.query('UPDATE card_versions SET object_key=$2 WHERE id=$1',[job.payload.cardId,key]);
  await emit(c,'AdmitCardIssued',{candidateId:active.candidate_id,cardId:job.payload.cardId,version:active.version},job.trace_id);
 });
}

export async function cardJob(job: Job) {
 const {rows: [card]} = await pool.query<{
  id: string; candidate_id: string; seat: Seat; version: number; desired: number;
  min_valid_version: number; photo_version: number; photo_key: string | null; photo_sha256: string | null;
 }>(`SELECT c.*,h.version AS desired,h.min_valid_version FROM card_versions c
     JOIN card_heads h USING(candidate_id) WHERE c.id=$1`,[job.payload.cardId]);
 if (!card) throw new Error('Missing card input');
 if (card.version !== card.desired || card.version < card.min_valid_version) {
  await complete(job,async () => {});
  return;
 }

 const pdf = await PDFDocument.create();
 pdf.setCreationDate(new Date('2026-01-01T00:00:00Z'));
 pdf.setModificationDate(new Date('2026-01-01T00:00:00Z'));
 const page = pdf.addPage();
 const font = await pdf.embedFont(StandardFonts.Helvetica);
 page.drawText(`ParikshaHub - synthetic demo\nCandidate: ${card.candidate_id}\nCentre: ${card.seat.centre}\nShift: ${card.seat.shift}\nCard: ${card.id}\nPhoto version: ${card.photo_version}`,
  {x:45,y:780,size:14,font,lineHeight:24});
 if (card.photo_key) {
  const photo = await readObject(card.photo_key);
  if (photoDigest(photo) !== card.photo_sha256) throw new Error('Stored photo digest mismatch');
  const image = await pdf.embedPng(photo);
  page.drawImage(image,{x:250,y:460,...image.scaleToFit(140,140)});
 } else {
  page.drawText('Demo photo placeholder',{x:250,y:530,size:12,font});
 }
 const qrUrl = process.env.PUBLIC_QR_URL || process.env.PUBLIC_CREDENTIALS_URL || 'http://localhost:3002';
 const png = await QRCode.toBuffer(`${qrUrl}/qr/${card.id}`,{errorCorrectionLevel:'M',margin:2});
 const qr = await pdf.embedPng(png);
 page.drawImage(qr,{x:45,y:460,width:140,height:140});

 // The lease-specific key prevents a late writer from overwriting any PDF
 // that was selected by a newer lease for this or another generation.
 const key = `cards/${card.id}/v${card.version}/${job.lease_token}.pdf`;
 await ensureBucket();
 await writePdf(key,await pdf.save());
 await cut(job,'afterUpload');
 await publishCard(job,key);
}

async function isCurrent(cardId: string) {
 const {rows: [result]} = await pool.query<{valid: boolean}>(`SELECT EXISTS(
  SELECT 1 FROM card_heads h ${currentCard} WHERE c.id=$1) AS valid`,[cardId]);
 return result.valid;
}

export function qrApi(app: express.Express) {
 app.get('/qr/:id',async (req,res) => {
  const id = req.params.id;
  const validId = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id);
  const valid = validId && await isCurrent(id);
  res.set('Cache-Control','no-store').type('json').end(JSON.stringify({valid}));
 });
}

export function credentials(app: express.Express) {
 qrApi(app);
 app.post('/admin/cards/:candidateId/reprint',admin,async (req,res) => {
  const candidateId = z.string().min(1).parse(req.params.candidateId);
  const requestId = z.uuid().parse(req.get('Idempotency-Key'));
  const receipt = await requestCardReissue(candidateId,requestId,{kind:'reprint'},req.traceId);
  res.status(202).json(receipt);
 });
 const parsePhoto = express.raw({type:'image/png',limit:maxPhotoBytes,inflate:false});
 app.post('/photo',(req,res,next) => {
  subject(req);
  if (!req.is('image/png')) throw new HttpError(415,'Expected image/png');
  parsePhoto(req,res,error => {
   if (!error) return next();
   next(new HttpError(error.status === 413 ? 413 : 400,'Unreadable or oversized PNG photo'));
  });
 },async (req,res) => {
  const candidateId = subject(req);
  const requestId = z.uuid().parse(req.get('Idempotency-Key'));
  const photo = decodeCardPhoto(req.body);
  const receipt = await requestCardReissue(candidateId,requestId,{kind:'photo',...photo},req.traceId);
  res.status(202).json(receipt);
 });

 app.get('/card',async (req,res) => {
  const candidateId = subject(req);
  const {rows: [card]} = await pool.query<{desired: number; id: string | null; version: number | null; object_key: string | null}>(`
   SELECT h.version AS desired,c.id,c.version,c.object_key FROM card_heads h
   LEFT ${currentCard} WHERE h.candidate_id=$1`,[candidateId]);
  if (!card) { res.status(202).json({state:'awaiting-allocation'}); return; }
  if (!card.id || !card.object_key) {
   res.status(202).json(card.desired === 1 ? {state:'queued'} : {state:'reissuing',version:card.desired});
   return;
  }
  if (req.query.download === 'true') {
   const objectKey = card.object_key;
   const bytes = await cachedBytes(`card:${card.id}:${card.version}`,() => readObject(objectKey));
   // Revocation can commit while the cache or object read is in flight.
   if (!await isCurrent(card.id)) throw new HttpError(409,'Card changed during download; retry');
   res.set('Cache-Control','no-store').set('Content-Length',String(bytes.length)).type('application/pdf').end(bytes);
   return;
  }
  res.json({id:card.id,version:card.version,state:card.version === card.desired ? 'ready' : 'replacement-queued'});
 });

 app.get('/admin/state',admin,async (_req,res) => res.json((await pool.query(`
  SELECT h.candidate_id,h.version,c.id,c.object_key,CASE WHEN c.id IS NULL THEN 'pending' ELSE 'ready' END AS state
  FROM card_heads h LEFT ${currentCard} ORDER BY h.candidate_id`)).rows));
}
