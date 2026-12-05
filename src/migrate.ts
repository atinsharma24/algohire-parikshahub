import {readFile,readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {pool,transaction,owner} from './db.js';
try{await transaction(async c=>{
 await c.query('SELECT pg_advisory_xact_lock(8191)');
 await c.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())');
 for(const name of (await readdir(`migrations/${owner}`)).filter(n=>n.endsWith('.sql')).sort()){
  const source=await readFile(`migrations/${owner}/${name}`,'utf8');const hash=createHash('sha256').update(source).digest('hex');
  const prior=await c.query('SELECT checksum FROM schema_migrations WHERE name=$1',[name]);
  if(prior.rowCount){if(prior.rows[0].checksum!==hash)throw new Error(`Changed migration ${name}`);continue;}
  await c.query(source);await c.query('INSERT INTO schema_migrations(name,checksum) VALUES($1,$2)',[name,hash]);
 }
});console.log(`${owner}: migrations applied`);}finally{await pool.end();}
