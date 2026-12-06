import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {Client,Pool} from 'pg';
import express from 'express';
import {serving,stageProjection,currentResultSql} from '../../src/serving.js';
import {fixture} from '../fixtures/results.js';
import {verifySnapshot,sha256} from '../../src/result-contract.js';

test('serving and assessment database connections are isolated both ways',async()=>{
 const url=new URL(process.env.SERVING_DATABASE_URL!);
 const assessmentUrl=new URL(process.env.ASSESSMENT_DATABASE_URL!);assessmentUrl.pathname='/serving';const reverse=new Client({connectionString:assessmentUrl.toString()});try{await assert.rejects(reverse.connect(),/permission denied/);}finally{await reverse.end();}
 for(const name of ['assessment','admissions','credentials']){
  url.pathname=`/${name}`;const c=new Client({connectionString:url.toString()});
  try{await assert.rejects(c.connect(),/permission denied/);}finally{await c.end();}
 }
});
test('real Postgres + HTTP: timed atomic revisions, immutable rows, rollback, dedupe and candidate privacy',async()=>{
 const pool=new Pool({connectionString:process.env.SERVING_DATABASE_URL!});const c=await pool.connect();
 // All fixtures and even their schema are rolled back. Never reset or edit an
 // existing cohort; repeated runs do not consume public revision numbers.
 const schema='verification_'+randomUUID().replaceAll('-','');
 const app=express();serving(app,c);
 app.use((err:any,_req:express.Request,res:express.Response,_next:express.NextFunction)=>res.status(err.status||500).json({error:String(err)}));
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');const address=server.address();assert.ok(address&&typeof address==='object');const base=`http://127.0.0.1:${address.port}`;
 const get=(path='/result',token='demo-token-1')=>fetch(base+path,{headers:{authorization:`Bearer ${token}`}});
 try{
  await c.query('BEGIN');await c.query(`CREATE SCHEMA "${schema}"`);await c.query(`SET LOCAL search_path TO "${schema}"`);
  await c.query("SET LOCAL lock_timeout='3s'");
  for(const file of ['0001_runtime.sql','0002_results.sql'])await c.query(await readFile(`migrations/serving/${file}`,'utf8'));
  const f=fixture(),v=verifySnapshot(f.bytes,f.event),t=Date.parse(f.event.publishAt);
  await c.query('UPDATE business_clock SET frozen_at=$1',[new Date(t-1)]);
  await stageProjection(c,v.event,v.snapshot,'integration-test');
  await stageProjection(c,v.event,v.snapshot,'duplicate-test');
  assert.equal((await c.query('SELECT count(*)::int AS n FROM candidate_results')).rows[0].n,2);
  assert.equal((await c.query("SELECT count(*)::int AS n FROM outbox WHERE type='ResultProjectionPrepared'")).rows[0].n,1);
  let response=await get();assert.equal(response.status,202);assert.deepEqual(await response.json(),{candidateId:'demo-1',status:'unpublished'});
  assert.deepEqual(await (await get('/result/revisions')).json(),{candidateId:'demo-1',revisions:[]});
  assert.equal((await get('/result','invalid')).status,401);
  assert.equal((await get('/result?candidateId=demo-2')).status,400);
  assert.equal((await get('/result?revision=1')).status,400);
  await c.query('UPDATE business_clock SET frozen_at=$1',[new Date(t)]);
  for(const i of [1,2]){response=await get('/result',`demo-token-${i}`);assert.equal(response.status,200);const row:any=await response.json();assert.equal(row.candidateId,`demo-${i}`);assert.equal(row.rank,i);assert.equal(row.revision,1);assert.equal(row.dob,undefined);assert.equal(row.answers,undefined);}
  // A newer revision is all staged but invisible until its own exact boundary.
  const next=fixture(2);next.snapshot.publishAt=next.event.publishAt=new Date(t+60000).toISOString();
  next.snapshot.results[0].normalised=3;next.snapshot.results[0].quarters=12;
  const bytes=Buffer.from(JSON.stringify(next.snapshot));next.event.sha256=sha256(bytes);next.event.objectKey=`results/${next.event.sha256}.json`;
  const nv=verifySnapshot(bytes,next.event);await stageProjection(c,nv.event,nv.snapshot,'correction');
  assert.equal((await (await get()).json() as any).revision,1);
  assert.equal((await (await get('/result/revisions')).json() as any).revisions.length,1);
  await c.query('UPDATE business_clock SET frozen_at=$1',[new Date(t+60000)]);
  assert.equal((await (await get()).json() as any).revision,2);
  const history:any=await (await get('/result/revisions')).json();assert.deepEqual(history.revisions.map((r:any)=>[r.revision,r.quarters]),[[1,16],[2,12]]);
  for(const sql of ["UPDATE candidate_results SET result='{}' WHERE revision=1","DELETE FROM result_revisions WHERE revision=2"]){await c.query('SAVEPOINT immutable');await assert.rejects(c.query(sql),/immutable record/);await c.query('ROLLBACK TO SAVEPOINT immutable');}
  // Failure after inserting revision metadata rolls back every part of the import.
  const third=fixture(3);third.snapshot.publishAt=third.event.publishAt=new Date(t+120000).toISOString();third.snapshot.results[1].candidateId='demo-1';
  await c.query('SAVEPOINT partial');await assert.rejects(stageProjection(c,third.event,third.snapshot as any,'bad-import'),/duplicate key/);await c.query('ROLLBACK TO SAVEPOINT partial');
  assert.equal((await c.query('SELECT 1 FROM result_revisions WHERE revision=3')).rowCount,0);
  // A legitimate but late revision must not silently activate.
  const late=fixture(3);late.snapshot.publishAt=late.event.publishAt=new Date(t+120000).toISOString();
  await c.query('UPDATE business_clock SET frozen_at=$1',[new Date(t+180000)]);
  await c.query('SAVEPOINT late');await assert.rejects(stageProjection(c,late.event,late.snapshot as any,'late'),/Missed publication/);await c.query('ROLLBACK TO SAVEPOINT late');
  assert.equal((await c.query(currentResultSql,['demo-2'])).rows[0].revision,2);
 }finally{server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));await c.query('ROLLBACK');c.release();await pool.end();}
});
