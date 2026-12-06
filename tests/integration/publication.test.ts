import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile,readdir} from 'node:fs/promises';
import {once} from 'node:events';
import {Pool} from 'pg';
import express from 'express';
import {ZodError} from 'zod';
import {publication,buildPublicationSnapshot} from '../../src/publication.js';
import {verifySnapshot} from '../../src/result-contract.js';

test('real publication API: final-ready barrier, immutable retry, durable job and minimal snapshot provenance',async()=>{
 const pool=new Pool({connectionString:process.env.ASSESSMENT_DATABASE_URL!}),c=await pool.connect();
 const app=express();app.use(express.json());app.use((req,_res,next)=>{req.traceId='publication-integration';next();});
 publication(app,{query:c.query.bind(c),transaction:async fn=>{await c.query('SAVEPOINT request');try{const value=await fn(c);await c.query('RELEASE SAVEPOINT request');return value;}catch(e){await c.query('ROLLBACK TO SAVEPOINT request');throw e;}}});
 app.use((err:any,_req:express.Request,res:express.Response,_next:express.NextFunction)=>res.status(err instanceof ZodError?400:err.status||500).json({error:String(err)}));
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');const address=server.address();assert.ok(address&&typeof address==='object');
 const post=(body:unknown,token='local-admin')=>fetch(`http://127.0.0.1:${address.port}/publications`,{method:'POST',headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},body:JSON.stringify(body)});
 try{
  await c.query('BEGIN');const schema='verification_'+randomUUID().replaceAll('-','');await c.query(`CREATE SCHEMA "${schema}"`);await c.query(`SET LOCAL search_path TO "${schema}"`);
  for(const file of (await readdir('migrations/assessment')).filter(f=>f.endsWith('.sql')).sort())await c.query(await readFile('migrations/assessment/'+file,'utf8'));
  const incomplete=randomUUID(),workflow=randomUUID(),hash='a'.repeat(64);
  const expected=[1,2].map(i=>({candidateId:`demo-${i}`,sheetId:`sheet-${i}`,shift:'s1',dob:'2000-01-01'}));
  for(const version of [1,2])await c.query('INSERT INTO answer_keys(version,content,reason) VALUES($1,$2,$3)',[version,{s1:Array.from({length:4},()=>({accepted:['A'],dropped:false}))},'Test key']);
  await c.query("INSERT INTO workflows(id,key_version,state,expected,reason,trace_id) VALUES($1,1,'scoring',$3,'Incomplete','test'),($2,2,'ready',$3,'Final','test')",[incomplete,workflow,JSON.stringify(expected)]);
  const results=expected.map((e,i)=>({...e,answers:[],quarters:i===0?16:-4,wrong:i===0?0:4,outcomes:Array(4).fill(i===0?'correct':'wrong'),normalised:i===0?4:-1,rank:i+1}));
  for(const r of results){await c.query("INSERT INTO sheets(id,candidate_id,shift,digest,object_key,answers,state) VALUES($1,$2,'s1',$3,'private-image','[]','ready')",[r.sheetId,r.candidateId,hash]);await c.query('INSERT INTO scores(workflow_id,sheet_id,image_digest,key_version,quarters,wrong,outcomes) VALUES($1,$2,$3,2,$4,$5,$6)',[workflow,r.sheetId,hash,r.quarters,r.wrong,JSON.stringify(r.outcomes)]);}
  await c.query('INSERT INTO normalisations VALUES($1,$2,$3,$4)',[workflow,{rule:'independent two-row fixture'},JSON.stringify(results),hash]);
  const body={revision:1,workflowId:workflow,publishAt:'2090-01-01T12:00:00.000Z',reason:'Final declaration',finalKey:true};
  assert.equal((await post(body,'demo-token-1')).status,401);
  assert.equal((await post({...body,finalKey:false})).status,400);
  assert.equal((await post({...body,workflowId:incomplete})).status,409);
  assert.equal((await post({...body,publishAt:'2020-01-01T12:00:00.000Z'})).status,409);
  assert.equal((await post({...body,publishAt:'2090-01-01T12:00:00.001Z'})).status,400);
  await c.query('SAVEPOINT newer_key');
  try {
   await c.query("INSERT INTO answer_keys(version,content,reason) VALUES(3,'{}','Newer key without a completed workflow')");
   const oldKey=await post(body);
   assert.equal(oldKey.status,409);
   assert.match((await oldKey.json()).error,/latest registered key/);
   assert.equal((await c.query('SELECT revision FROM publications')).rowCount,0);
   assert.equal((await c.query("SELECT id FROM jobs WHERE kind='publication'")).rowCount,0);
  }finally{
   await c.query('ROLLBACK TO SAVEPOINT newer_key');
   await c.query('RELEASE SAVEPOINT newer_key');
  }
  let response=await post(body);assert.equal(response.status,202);const first=await response.json();response=await post(body);assert.equal(response.status,202);assert.deepEqual(await response.json(),first);
  assert.equal((await post({...body,reason:'Silent change'})).status,409);
  assert.equal((await c.query("SELECT count(*)::int AS n FROM jobs WHERE kind='publication'")).rows[0].n,1);
  assert.equal((await c.query("SELECT count(*)::int AS n FROM outbox WHERE type='TaskReady'")).rows[0].n,1);
  const built=await buildPublicationSnapshot(c,1),v=verifySnapshot(built.bytes,built.event);
  assert.equal(v.meta.keyVersion,2);assert.equal(v.meta.count,2);assert.deepEqual(v.snapshot.results.map(r=>[r.candidateId,r.quarters,r.normalised,r.rank]),[['demo-1',16,4,1],['demo-2',-4,-1,2]]);
  assert.ok(v.snapshot.results.every(r=>r.imageDigest===hash&&r.scorerVersion==='quarters-v1'&&!('dob' in r)&&!('answers' in r)));
  await c.query('SAVEPOINT immutable');await assert.rejects(c.query("UPDATE publications SET reason='silent' WHERE revision=1"),/immutable record/);await c.query('ROLLBACK TO SAVEPOINT immutable');
 }finally{server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));await c.query('ROLLBACK');c.release();await pool.end();}
});
