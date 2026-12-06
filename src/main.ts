import express from 'express';
import {randomUUID} from 'node:crypto';
import {ZodError} from 'zod';
import {owner,pool,ready} from './db.js';
import {admissions,allocationJob,allocationVerificationJob} from './admissions.js';
import {credentials,cardJob,qrApi} from './cards.js';
import {urgentCardPriority} from './card-reissue.js';
import {assessment,ingestJob,scoringJob,normalisationJob} from './assessment.js';
import {relay,consume} from './broker.js';
import {gatewayServer} from './gateway.js';
import {publication,publicationJob} from './publication.js';
import {serving,projectionJob} from './serving.js';
import {deliveryApi,deliveryWorker} from './notices.js';
import {noticeReleaseWorker} from './notice-release.js';
import {noticeSimulatorApp,noticeSimulatorWorker} from './notice-simulator.js';
import {runtimeApi} from './runtime-api.js';
import {HttpError} from './http.js';
import {work} from './jobs.js';
import {randomUUID as providerEventId} from 'node:crypto';
const mode=process.env.MODE||'api';
if(mode==='qr-api'&&owner!=='credentials')throw new Error('QR API requires the credentials owner');
await ready();
if(mode==='relay')await relay();
else if(mode==='consumer')await consume();
else if(mode==='notice-release'){if(owner!=='serving')throw new Error('notice-release requires serving');await noticeReleaseWorker();}
else if(mode==='delivery'){if(owner!=='delivery')throw new Error('delivery requires delivery owner');await deliveryWorker();}
else if(mode==='notice-simulator'){if(owner!=='simulator')throw new Error('notice-simulator requires simulator');noticeSimulatorApp().listen(Number(process.env.PORT||3011),'0.0.0.0');await noticeSimulatorWorker();}
else if(mode==='cards'||mode==='cards-urgent')await work('card',cardJob,mode==='cards-urgent'?urgentCardPriority:undefined);
else if(mode==='allocation-verify')await work('allocate-verify',allocationVerificationJob);
else if(mode==='allocation')await work('allocate',allocationJob);
else if(mode==='ingest')await work('ingest',ingestJob);
else if(mode==='score')await work('score',scoringJob);
else if(mode==='normalise')await work('normalise',normalisationJob);
else if(mode==='publication')await work('publication',publicationJob);
else if(mode==='project')await work('project',projectionJob);
else if(owner==='simulator'){
 const server=gatewayServer({
  async charge(key,candidateId){await pool.query("INSERT INTO charges VALUES($1,$2,50000,'success') ON CONFLICT(idempotency_key) DO NOTHING",[key,candidateId]);const r=await pool.query('SELECT candidate_id FROM charges WHERE idempotency_key=$1',[key]);if(r.rows[0].candidate_id!==candidateId)throw new Error('Idempotency key reused');},
  async schedule(key){await transactionCallbacks(key);},
  async advance(){await pool.query('UPDATE simulator_clock SET offset_seconds=offset_seconds+3600');},
  async ledger(){return {charges:(await pool.query('SELECT * FROM charges ORDER BY candidate_id')).rows,callbacks:(await pool.query('SELECT * FROM callbacks ORDER BY due_at,id')).rows};},
  async get(key){return {...((await pool.query('SELECT status,candidate_id FROM charges WHERE idempotency_key=$1',[key])).rows[0]||{status:'unknown'}),amount:50000,currency:'INR'};}
 },process.env.INTERNAL_TOKEN||'local-internal');server.listen(3010,'0.0.0.0');
 let delivering=false;setInterval(async()=>{if(delivering)return;delivering=true;try{await deliverCallbacks();}catch(e){console.error('callback retry',String(e));}finally{delivering=false;}},250);
}else{
 const app=express();app.disable('x-powered-by');app.use(express.json({limit:'2mb'}));
 app.use((req,res,next)=>{req.traceId=req.headers['x-trace-id']?.toString().slice(0,100)||randomUUID();res.setHeader('x-trace-id',req.traceId);res.setHeader('Cache-Control','no-store');next();});
 app.get('/health',async(_req,res)=>{await ready();res.json({owner,status:'ready'});});
 if(mode==='qr-api')qrApi(app);
 else{
  runtimeApi(app);
  if(owner==='delivery')deliveryApi(app);
  if(owner==='admissions')admissions(app);if(owner==='credentials')credentials(app);if(owner==='assessment'){assessment(app);publication(app);}if(owner==='serving')serving(app);
 }
 app.use((err:unknown,req:express.Request,res:express.Response,_next:express.NextFunction)=>{console.error(JSON.stringify({traceId:req.traceId,error:String(err)}));const status=err instanceof HttpError?err.status:err instanceof ZodError?400:500;res.status(status).json({error:status<500?String(err):'Internal error',traceId:req.traceId});});
 app.listen(Number(process.env.PORT||3001),'0.0.0.0',()=>console.log(`${owner} listening`));
}

async function transactionCallbacks(key:string){
 const {transaction}=await import('./db.js');await transaction(async c=>{for(const delay of [0,0,3600])await c.query("INSERT INTO callbacks(id,provider_key,due_at) SELECT $1,$2,now()+make_interval(secs=>offset_seconds+$3) FROM simulator_clock",[providerEventId(),key,delay]);});
}
async function deliverCallbacks(){
 const rows=(await pool.query("SELECT cb.* FROM callbacks cb,simulator_clock cl WHERE NOT cb.delivered AND cb.due_at<=now()+make_interval(secs=>cl.offset_seconds) ORDER BY due_at LIMIT 20")).rows;
 for(const row of rows){const response=await fetch(`${process.env.ADMISSIONS_URL||'http://admissions:3001'}/payments/callback`,{method:'POST',headers:{authorization:`Bearer ${process.env.INTERNAL_TOKEN||'local-internal'}`,'content-type':'application/json'},body:JSON.stringify({key:row.provider_key,eventId:row.id,status:'success',amount:50000,currency:'INR'}),signal:AbortSignal.timeout(2000)});if(response.ok)await pool.query('UPDATE callbacks SET delivered=true WHERE id=$1',[row.id]);}
}
