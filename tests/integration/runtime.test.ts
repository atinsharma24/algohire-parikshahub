import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {pool,transaction} from '../../src/db.js';
import {enqueue,claim,complete,fail} from '../../src/jobs.js';
import {ensureBucket,writeObject,readPdf} from '../../src/storage.js';
after(async()=>pool.end());
test('Postgres: owner role cannot connect to another owner database',async()=>{
 const {Client}=await import('pg');const url=new URL(process.env.DATABASE_URL!);url.pathname='/credentials';const client=new Client({connectionString:url.toString()});await assert.rejects(client.connect(),/permission denied/);await client.end();
});
test('Postgres: urgent priority, lease recovery, stale fence and atomic effect',async()=>{
 const kind='test-'+randomUUID();
 await transaction(async c=>{await enqueue(c,kind,'bulk',{},'test',10);await enqueue(c,kind,'urgent',{},'test',0);});
 const first=await claim(kind);assert.ok(first);const row=(await pool.query('SELECT effect_key FROM jobs WHERE id=$1',[first.id])).rows[0];assert.equal(row.effect_key,'urgent');
 await pool.query("UPDATE jobs SET lease_until=now()-interval '1 second' WHERE id=$1",[first.id]);
 const reclaimed=await claim(kind);assert.ok(reclaimed);assert.equal(reclaimed.id,first.id);assert.notEqual(reclaimed.lease_token,first.lease_token);
 let staleRan=false;assert.equal(await complete(first,async()=>{staleRan=true;}),false);assert.equal(staleRan,false);
 assert.equal(await complete(reclaimed,async c=>{await c.query('INSERT INTO alerts VALUES($1,$2,$3)',[randomUUID(),reclaimed.id,'fence proof']);}),true);
 assert.equal(await complete(reclaimed,async()=>{throw new Error('duplicate effect');}),false);
 assert.equal((await pool.query('SELECT count(*)::int AS n FROM alerts WHERE job_id=$1',[first.id])).rows[0].n,1);
 const bulk=await claim(kind);assert.ok(bulk);await pool.query('UPDATE jobs SET max_attempts=1 WHERE id=$1',[bulk.id]);await fail(bulk,'poison fixture');assert.equal((await pool.query('SELECT state FROM jobs WHERE id=$1',[bulk.id])).rows[0].state,'dead');
});
test('S3: bytes persist, unsigned object and bucket reads denied',async()=>{
 await ensureBucket();const key='test/'+randomUUID(),body=Buffer.from('synthetic private artifact');await writeObject(key,body,'application/octet-stream');assert.deepEqual(Buffer.from(await readPdf(key)),body);
 const base=process.env.S3_URL!;assert.equal((await fetch(`${base}/parikshahub/${key}`)).status,403);assert.equal((await fetch(`${base}/parikshahub`)).status,403);
});
