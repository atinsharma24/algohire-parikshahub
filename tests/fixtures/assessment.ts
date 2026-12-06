import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {readFile,readdir} from 'node:fs/promises';
import type {Server} from 'node:http';
import type {TestContext} from 'node:test';
import express from 'express';
import {Client,type Pool} from 'pg';
import {ZodError} from 'zod';

type Answer='A'|'B'|'C'|'D'|null;
type Entry={sheetId:string;candidateId:string;shift:string;sha256:string};
export type SheetFixture={entry:Entry;dob:string;bytes:Buffer;answers:Answer[]};
type ScoreRow={sheet_id:string;image_digest:string;key_version:number;quarters:number;wrong:number};
type ExpectedSheet=Omit<Entry,'sha256'>&{dob:string};
type Workflow={
 id:string;
 state:'scoring'|'ready'|'blocked';
 expected:ExpectedSheet[];
 missing:(Omit<ExpectedSheet,'dob'>&{state:'missing'|'accepted'|'quarantined'|'ingest_failed'})[];
 scores:ScoreRow[];
 normalisation:{digest:string;results:(ExpectedSheet&{normalised:number})[]}|null;
};

export const sha256=(bytes:Buffer|string)=>createHash('sha256').update(bytes).digest('hex');
export function fixture(i:number,shift:string,answers:Answer[],dob='2000-01-01',bytes=Buffer.from(`P2\n# answers:${JSON.stringify(answers)}\n2 2\n255\n0 255 255 0\n`)):SheetFixture{
 const candidateId=`demo-${i}`;
 return {entry:{sheetId:`exam-2026-${candidateId}-${shift}`,candidateId,shift,sha256:sha256(bytes)},dob,bytes,answers};
}

export function board9(){
 const letters=['A','B','C','D'] as const;
 const lines=['------','BABBBB','BC----','------','---A--','--DAA-','---B--','---A--','---D--'];
 const dates:Record<number,string>={2:'1996-01-01',5:'1998-01-01',6:'2001-01-01'};
 return lines.map((line,index)=>{
  const shift=Math.floor(index/3);
  const answers=Array.from(line.padEnd(150,'-'),answer=>answer==='-'?null:letters[(answer.charCodeAt(0)-65+shift)%4]);
  return fixture(index+1,`shift-${shift+1}`,answers,dates[index+1]);
 });
}

export async function assessmentFixture(t:TestContext,sheets:SheetFixture[]){
 const connectionString=process.env.ASSESSMENT_DATABASE_URL;
 assert.ok(connectionString,'Run with a migrated project and ASSESSMENT_DATABASE_URL');
 assert.ok(process.env.S3_URL,'Run with the project object store');
 const schema='sheet_test_'+randomUUID().replaceAll('-','');
 const setup=new Client({connectionString});
 await setup.connect();
 let pool:Pool|undefined;
 let server:Server|undefined;
 t.after(async()=>{
  try{
   if(server?.listening){
    server.closeAllConnections();
    await new Promise<void>(resolve=>server!.close(()=>resolve()));
   }
   await pool?.end();
   await setup.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  }finally{await setup.end();}
 });
 await setup.query(`CREATE SCHEMA "${schema}"`);
 await setup.query(`SET search_path TO "${schema}"`);
 for(const file of (await readdir('migrations/assessment')).filter(name=>name.endsWith('.sql')).sort()){
  await setup.query(await readFile(`migrations/assessment/${file}`,'utf8'));
 }
 const allocationId='assessment-fixture-allocation';
 for(const {entry,dob} of sheets){
  await setup.query('INSERT INTO roster(candidate_id,shift,dob,allocation_id) VALUES($1,$2,$3,$4)',[entry.candidateId,entry.shift,dob,allocationId]);
 }
 const identityDigest=sha256(JSON.stringify(sheets.map(sheet=>sheet.entry.candidateId).sort()));
 await setup.query('INSERT INTO allocation_manifests VALUES($1,$2,$3)',[allocationId,sheets.length,identityDigest]);
 // Node's test runner isolates each test file in a process. Import owner modules
 // after configuring the pool so route and worker transactions use this schema.
 const url=new URL(connectionString);
 url.searchParams.set('options',`-c search_path=${schema}`);
 process.env.DATABASE_URL=url.toString();
 process.env.OWNER='assessment';
 const db=await import('../../src/db.js');
 pool=db.pool;
 assert.equal((await db.pool.query('SELECT current_schema() AS schema')).rows[0].schema,schema);
 const {assessment,ingestJob,scoringJob,normalisationJob}=await import('../../src/assessment.js');
 const {publication}=await import('../../src/publication.js');
 const {claim,fail}=await import('../../src/jobs.js');
 const app=express();
 const aborts=new Map<string,number>();
 app.use((req,_res,next)=>{
  req.traceId=`test-${schema}`;
  if(req.method==='PUT'){
   let received=0;
   req.on('data',(chunk:Buffer)=>{received+=chunk.length;});
   req.once('aborted',()=>aborts.set(req.path,received));
  }
  next();
 });
 app.use(express.json({limit:'2mb'}));
 assessment(app);
 publication(app);
 app.use((err:{status?:number},_req:express.Request,res:express.Response,_next:express.NextFunction)=>{
  res.status(err instanceof ZodError?400:err.status||500).json({error:String(err)});
 });
 server=app.listen(0,'127.0.0.1');
 await once(server,'listening');
 const address=server.address();
 assert.ok(address&&typeof address==='object');
 const base=`http://127.0.0.1:${address.port}`;
 const admin=process.env.ADMIN_TOKEN||'local-admin';
 const internal=process.env.INTERNAL_TOKEN||'local-internal';
 const uploadPath=(session:string,entry:Entry)=>`/uploads/${session}/${entry.sheetId}`;
 async function call(path:string,status:number,body?:unknown,token=admin){
  const response=await fetch(base+path,{
   method:body===undefined?'GET':'POST',
   headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},
   body:body===undefined?undefined:JSON.stringify(body),
   signal:AbortSignal.timeout(10000)
  });
  const responseBody=await response.text();
  assert.equal(response.status,status,`${path} ${responseBody}`);
  return JSON.parse(responseBody);
 }
 async function put(session:string,{entry,bytes}:SheetFixture,status=200){
  const response=await fetch(base+uploadPath(session,entry),{
   method:'PUT',headers:{authorization:`Bearer ${internal}`,'content-type':'application/octet-stream'},
   body:new Uint8Array(bytes),signal:AbortSignal.timeout(10000)
  });
  const body=await response.text();
  assert.equal(response.status,status,`${entry.sheetId} ${body}`);
  return JSON.parse(body);
 }
 async function startWorkflow(version:number,choices:Record<string,NonNullable<Answer>>){
  const content=Object.fromEntries([...new Set(sheets.map(s=>s.entry.shift))].map(shift=>[
   shift,Array.from({length:sheets[0].answers.length},()=>({accepted:[choices[shift]],dropped:false}))
  ]));
  await call('/keys',201,{version,content,reason:'Synthetic answer key'});
  return await call('/workflows',202,{keyVersion:version,reason:'Synthetic scoring workflow'}) as Pick<Workflow,'id'|'expected'|'state'>;
 }
 const handlers={ingest:ingestJob,score:scoringJob,normalise:normalisationJob};
 async function workOne(kind:keyof typeof handlers){
  const job=await claim(kind);
  if(!job)return null;
  try{await handlers[kind](job);}catch(error){await fail(job,error);}
  return job;
 }
 async function due(kind:keyof typeof handlers,effectKey?:string){
  // Make the next retry due in this test schema without sleeping through backoff.
  await db.pool.query("UPDATE jobs SET available_at=now() WHERE kind=$1 AND state='pending' AND ($2::text IS NULL OR effect_key=$2)",[kind,effectKey??null]);
 }
 async function drain(kind:keyof typeof handlers,limitForFixture=3*sheets.length){
  let count=0;
  while(await workOne(kind))assert.ok(++count<=limitForFixture,`Unexpected number of due ${kind} jobs`);
  return count;
 }
 return {
  base,internal,uploadPath,aborts,put,call,workOne,due,drain,claim,scoringJob,
  pool:db.pool,identityDigest,schema,traceId:`test-${schema}`,
  open:(sessionId:string,manifest=sheets.map(s=>s.entry),status=200)=>call('/uploads',status,{sessionId,hub:sessionId,manifest},internal),
  session:(session:string)=>call(`/uploads/${session}`,200,undefined,internal) as Promise<{missing:Entry[];received:number}>,
  workflow:(id:string)=>call(`/workflows/${id}`,200) as Promise<Workflow>,
  startWorkflow,
 };
}
