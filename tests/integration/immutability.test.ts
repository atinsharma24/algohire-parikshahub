import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {Client} from 'pg';
const base=new URL(process.env.DATABASE_URL!);base.username='assessment';base.password='local-assessment';base.pathname='/assessment';
const c=new Client({connectionString:base.toString()});await c.connect();after(()=>c.end());
test('Postgres rejects answer-key mutation and deletion',async()=>{const version=1000000+Math.floor(Math.random()*100000000);await c.query('INSERT INTO answer_keys(version,content,reason) VALUES($1,$2,$3)',[version,{},'immutability test fixture']);await assert.rejects(c.query('UPDATE answer_keys SET reason=$2 WHERE version=$1',[version,'silent correction']),/immutable record/);await assert.rejects(c.query('DELETE FROM answer_keys WHERE version=$1',[version]),/immutable record/);});
