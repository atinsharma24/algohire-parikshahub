import amqp from 'amqplib';
import {z} from 'zod';
import {pool,owner,transaction} from './db.js';
import {enqueue,sleep} from './jobs.js';
import {preparedResult} from './result-contract.js';
import {noticePage} from './notice-contract.js';
import {acceptNoticePage} from './notices.js';
import {randomUUID} from 'node:crypto';
export {sleep} from './jobs.js';
export async function connect(){
 const connection=await amqp.connect(process.env.AMQP_URL||'amqp://local:local-broker@localhost');
 connection.on('error',e=>console.error('broker',e.message));connection.on('close',()=>process.exit(1));
 const ch=await connection.createConfirmChannel();
 await ch.assertExchange('domain','topic',{durable:true});
 for(const target of ['admissions','credentials','assessment','serving','delivery']){
  await ch.assertQueue(`${target}.dead`,{durable:true});
  await ch.assertQueue(`${target}.events`,{durable:true,arguments:{'x-queue-type':'quorum','x-dead-letter-exchange':'','x-dead-letter-routing-key':`${target}.dead`,'x-delivery-limit':10}});
  await ch.bindQueue(`${target}.events`,'domain',`${target}.TaskReady`);
 }
 for(const target of ['credentials','assessment'])await ch.bindQueue(`${target}.events`,'domain','admissions.SeatAllocated');
 await ch.bindQueue('assessment.events','domain','admissions.AllocationClosed');
 await ch.bindQueue('serving.events','domain','assessment.ResultPublicationPrepared');
 await ch.bindQueue('delivery.events','domain','serving.ResultNoticeDue');
 return ch;
}
export async function relay(){const ch=await connect();while(true){
 const n=await transaction(async c=>{const r=await c.query('SELECT * FROM outbox WHERE sent_at IS NULL ORDER BY created_at,id LIMIT 100 FOR UPDATE SKIP LOCKED');
 for(const row of r.rows)ch.publish('domain',`${owner}.${row.type}`,Buffer.from(JSON.stringify(row.payload)),{persistent:true,messageId:row.id,contentType:'application/json'});
 if(r.rowCount){await ch.waitForConfirms();await c.query('UPDATE outbox SET sent_at=now() WHERE id=ANY($1::uuid[])',[r.rows.map(x=>x.id)]);}return r.rowCount;
 });if(!n)await sleep(200);
}}
const envelope=z.object({id:z.uuid(),type:z.string(),version:z.literal(1),producer:z.string(),traceId:z.string(),data:z.any()});
const seatEvent=z.object({candidateId:z.string(),allocationId:z.string(),dob:z.string(),photoVersion:z.number().int(),seat:z.object({id:z.string(),centre:z.string(),shift:z.string(),district:z.string(),ground:z.boolean(),scribe:z.boolean()})});
export async function consume(){const ch=await connect();await ch.prefetch(8);await ch.consume(`${owner}.events`,async message=>{
 if(!message)return;let event;
 try{event=envelope.parse(JSON.parse(message.content.toString()));if(event.type==='SeatAllocated')event.data=seatEvent.parse(event.data);if(event.type==='AllocationClosed')event.data=z.object({allocationId:z.string(),expectedCount:z.number().int().min(0),identityDigest:z.string().regex(/^[a-f0-9]{64}$/)}).parse(event.data);if(event.type==='ResultPublicationPrepared'){if(owner!=='serving'||event.producer!=='assessment'||message.fields.routingKey!=='assessment.ResultPublicationPrepared')throw new Error('Unexpected result event owner/producer');event.data=preparedResult.parse(event.data);}
 if(event.type==='ResultNoticeDue'){if(owner!=='delivery'||event.producer!=='serving'||message.fields.routingKey!=='serving.ResultNoticeDue')throw new Error('Unexpected notice producer/route');event.data=noticePage.parse(event.data);}
 if(!['ResultNoticeDue','SeatAllocated','AllocationClosed','TaskReady','ResultPublicationPrepared'].includes(event.type))throw new Error('Unsupported type');}catch(e){console.error('parked event',String(e));ch.nack(message,false,false);return;}
 try{await transaction(async c=>{
  if(!(await c.query('INSERT INTO inbox(id) VALUES($1) ON CONFLICT DO NOTHING RETURNING id',[event.id])).rowCount)return;
  if(event.type==='TaskReady')return; // durable ledger polling also repairs lost wake-ups
  const d=event.data;
  if(event.type==='ResultNoticeDue'){await acceptNoticePage(c,d,event.traceId);return;}
  if(event.type==='ResultPublicationPrepared'){await enqueue(c,'project',`${d.revision}:${d.sha256}`,d,event.traceId);return;}
  if(event.type==='AllocationClosed'){if(owner==='assessment')await c.query('INSERT INTO allocation_manifests VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[d.allocationId,d.expectedCount,d.identityDigest]);return;}
  if(owner==='credentials'){
   await c.query('INSERT INTO card_heads(candidate_id,version) VALUES($1,1) ON CONFLICT DO NOTHING',[d.candidateId]);
   const card=await c.query('INSERT INTO card_versions(id,candidate_id,version,seat,photo_version) VALUES($1,$2,1,$3,$4) ON CONFLICT(candidate_id,version) DO NOTHING RETURNING id',[randomUUID(),d.candidateId,d.seat,d.photoVersion]);
   if(card.rowCount)await enqueue(c,'card',`${d.candidateId}:1`,{cardId:card.rows[0].id},event.traceId);
  }else if(owner==='assessment')await c.query('INSERT INTO roster VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',[d.candidateId,d.seat.shift,d.dob,d.allocationId]);
 });ch.ack(message);}catch(e){console.error('consumer unavailable',String(e));await sleep(1000);ch.nack(message,false,true);}
 });}
