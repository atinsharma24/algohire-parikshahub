import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Client} from 'pg';

const base=new URL(process.env.DATABASE_URL!);base.username='assessment';base.password='local-assessment';base.pathname='/assessment';
test('Postgres rejects answer-key mutation and deletion without publishing a fixture key',async()=>{
 const writer=new Client({connectionString:base.toString()}),observer=new Client({connectionString:base.toString()});
 try{
  await writer.connect();await observer.connect();
  const snapshot=async()=>(await observer.query('SELECT count(*)::text AS count, max(version) AS latest FROM answer_keys')).rows[0];
  const before=await snapshot();
  await writer.query('BEGIN');
  try{
   const version=1000000+Math.floor(Math.random()*100000000);
   await writer.query('INSERT INTO answer_keys(version,content,reason) VALUES($1,$2,$3)',[version,{},'immutability test fixture']);
   assert.deepEqual(await snapshot(),before,'uncommitted key must be invisible to other connections');
   for(const sql of ['UPDATE answer_keys SET reason=\'silent correction\' WHERE version=$1','DELETE FROM answer_keys WHERE version=$1']){
    await writer.query('SAVEPOINT rejected_write');
    try{await assert.rejects(writer.query(sql,[version]),/immutable record/);}
    finally{await writer.query('ROLLBACK TO SAVEPOINT rejected_write');await writer.query('RELEASE SAVEPOINT rejected_write');}
   }
   assert.equal((await writer.query('SELECT reason FROM answer_keys WHERE version=$1',[version])).rows[0].reason,'immutability test fixture');
  }finally{await writer.query('ROLLBACK');}
  assert.deepEqual(await snapshot(),before,'fixture must leave count and latest key unchanged');
 }finally{await Promise.allSettled([writer.end(),observer.end()]);}
});
