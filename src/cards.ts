import express from 'express';
import {PDFDocument,StandardFonts} from 'pdf-lib';
import QRCode from 'qrcode';
import {pool} from './db.js';
import {ensureBucket,writePdf,readPdf} from './storage.js';
import {complete,cut,type Job} from './jobs.js';
import {emit} from './events.js';
import {admin,subject} from './http.js';
import {cachedBytes} from './cache.js';
export async function cardJob(job:Job){
 await ensureBucket();const card=(await pool.query('SELECT * FROM card_versions WHERE id=$1',[job.payload.cardId])).rows[0];if(!card)throw new Error('Missing card input');
 const pdf=await PDFDocument.create();pdf.setCreationDate(new Date('2026-01-01T00:00:00Z'));pdf.setModificationDate(new Date('2026-01-01T00:00:00Z'));
 const page=pdf.addPage(),font=await pdf.embedFont(StandardFonts.Helvetica);
 page.drawText(`ParikshaHub - synthetic demo\nCandidate: ${card.candidate_id}\nCentre: ${card.seat.centre}\nShift: ${card.seat.shift}\nCard: ${card.id}\nPhoto version: ${card.photo_version}`,{x:45,y:780,size:14,font,lineHeight:24});
 const png=await QRCode.toDataURL(`${process.env.PUBLIC_CREDENTIALS_URL||'http://localhost:3002'}/qr/${card.id}`,{errorCorrectionLevel:'M',margin:2});
 const image=await pdf.embedPng(Buffer.from(png.split(',')[1],'base64'));page.drawImage(image,{x:45,y:460,width:140,height:140});
 // Attempt-specific key fences external writes too: an expired writer cannot
 // overwrite the artifact selected by a newer lease or input generation.
 const key=`cards/${card.id}/v${card.version}/${job.lease_token}.pdf`;
 await writePdf(key,await pdf.save());await cut(job,'afterUpload');
 await complete(job,async c=>{
  await c.query('UPDATE card_versions SET object_key=$2 WHERE id=$1',[card.id,key]);
  const active=await c.query('UPDATE card_heads SET active_id=$1 WHERE candidate_id=$2 AND version=$3 RETURNING candidate_id',[card.id,card.candidate_id,card.version]);
  if(active.rowCount)await emit(c,'AdmitCardIssued',{candidateId:card.candidate_id,cardId:card.id,version:card.version},job.trace_id);
 });
}
export function credentials(app:express.Express){
 app.get('/qr/:id',async(req,res)=>{if(!/^[0-9a-f-]{36}$/.test(String(req.params.id))){res.json({valid:false});return;}res.json((await pool.query('SELECT EXISTS(SELECT 1 FROM card_heads h JOIN card_versions c ON c.id=h.active_id WHERE c.id=$1 AND c.object_key IS NOT NULL) AS valid',[req.params.id])).rows[0]);});
 app.get('/card',async(req,res)=>{
  const id=subject(req);const r=await pool.query('SELECT c.*,h.version AS desired FROM card_heads h LEFT JOIN card_versions c ON c.id=h.active_id WHERE h.candidate_id=$1',[id]);
  if(!r.rowCount||!r.rows[0].object_key){res.status(202).json({state:r.rowCount?'queued':'awaiting-allocation'});return;}
  const card=r.rows[0];if(req.query.download==='true'){res.type('application/pdf').send(await cachedBytes(`card:${card.id}:${card.version}`,()=>readPdf(card.object_key)));return;}
  res.json({id:card.id,version:card.version,state:card.version===card.desired?'ready':'replacement-queued'});
 });
 app.get('/admin/state',admin,async(_req,res)=>res.json((await pool.query('SELECT h.candidate_id,h.version,c.id,c.object_key,CASE WHEN c.object_key IS NOT NULL THEN \'ready\' ELSE \'pending\' END AS state FROM card_heads h LEFT JOIN card_versions c ON c.id=h.active_id ORDER BY h.candidate_id')).rows));
}
