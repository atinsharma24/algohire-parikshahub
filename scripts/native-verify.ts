// Supplemental developer check using already-installed local PostgreSQL binaries.
// Does not replace the container-runtime-only setup or RabbitMQ scenarios.
import {spawn,spawnSync,type ChildProcess} from 'node:child_process';
import {mkdir,mkdtemp} from 'node:fs/promises';
import {createServer} from 'node:net';
import {Client} from 'pg';
async function port(){const s=createServer();await new Promise<void>(r=>s.listen(0,'127.0.0.1',r));const p=(s.address() as {port:number}).port;await new Promise<void>(r=>s.close(()=>r()));return p;}
const pgPort=await port(),s3Port=await port(),root=await mkdtemp('/private/tmp/algohire-allocation-');await mkdir(root,{recursive:true});await mkdir(`${root}/objects`);await mkdir(`${root}/socket`);
const children:ChildProcess[]=[];
function run(cmd:string,args:string[],env:NodeJS.ProcessEnv=process.env){const r=spawnSync(cmd,args,{stdio:'inherit',env});if(r.status!==0)throw new Error(`${cmd} failed (${r.status})`);}
async function child(cmd:string,args:string[],env:NodeJS.ProcessEnv=process.env){const p=spawn(cmd,args,{stdio:['ignore','pipe','pipe'],env});p.stdout?.on('data',d=>process.stdout.write(d));p.stderr?.on('data',d=>process.stderr.write(d));children.push(p);return p;}
try{
 run('initdb',['-D',`${root}/data`,'--username=postgres','--auth=trust','--no-instructions']);
 await child('postgres',['-D',`${root}/data`,'-h','127.0.0.1','-p',String(pgPort),'-k',`${root}/socket`]);
 const adminUrl=`postgres://postgres@127.0.0.1:${pgPort}/postgres`;
 for(let i=0;i<100;i++){const c=new Client({connectionString:adminUrl});try{await c.connect();await c.end();break;}catch{await c.end().catch(()=>{});if(i===99)throw new Error('Local Postgres did not start');await new Promise(r=>setTimeout(r,100));}}
 run('psql',[adminUrl,'-v','ON_ERROR_STOP=1','-f','infra/init.sql']);
 const database=(owner:string)=>`postgres://${owner}:local-${owner}@127.0.0.1:${pgPort}/${owner}`;
 for(const owner of ['admissions','credentials','assessment','simulator']){const env={...process.env,OWNER:owner,DATABASE_URL:database(owner)};run('node',['--import','tsx','src/migrate.ts'],env);run('node',['--import','tsx','src/seed.ts'],env);}
 await child('node',['scripts/object-store.cjs'],{...process.env,OBJECT_DIRECTORY:`${root}/objects`,OBJECT_PORT:String(s3Port),OBJECT_ADDRESS:'127.0.0.1'});
 const s3Url=`http://127.0.0.1:${s3Port}`;for(let i=0;i<100;i++){try{if((await fetch(`${s3Url}/health`)).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
 run('node',['--import','tsx','--test','tests/integration/runtime.test.ts','tests/integration/immutability.test.ts','tests/integration/allocation.test.ts'],{...process.env,ISOLATED_ALLOCATION_TEST:'1',OWNER:'admissions',DATABASE_URL:database('admissions'),S3_URL:s3Url});
 console.log(JSON.stringify({nativeIntegrationPassed:true,retainedData:root,containers:false,brokerTested:false}));
}finally{
 for(const p of children.reverse())if(p.exitCode===null){p.kill('SIGTERM');await new Promise<void>(resolve=>{p.once('exit',()=>resolve());setTimeout(()=>{if(p.exitCode===null)p.kill('SIGKILL');resolve();},5000).unref();});}
}
