import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:net';
import {Agent,request} from 'node:http';
import {S3Client,CreateBucketCommand,PutObjectCommand,GetObjectCommand} from '@aws-sdk/client-s3';
for(const hostname of ['127.0.0.1','minio']){
test(`real local S3 via ${hostname}: signed roundtrip, unsigned bucket/object and invalid signatures denied`,async()=>{
 const reserve=createServer();await new Promise<void>(r=>reserve.listen(0,'127.0.0.1',r));const port=(reserve.address() as {port:number}).port;await new Promise<void>(r=>reserve.close(()=>r()));
 const dir=await mkdtemp(join(tmpdir(),'pariksha-storage-'));const child=spawn('node',['scripts/object-store.cjs'],{env:{...process.env,OBJECT_PORT:String(port),OBJECT_ADDRESS:'127.0.0.1',OBJECT_DIRECTORY:dir},stdio:['ignore','pipe','pipe']});let errors='';child.stderr.on('data',d=>{errors+=d;});const url=`http://127.0.0.1:${port}`;
 // Keep the real endpoint/Host header in SigV4 while resolving only this client's
 // Docker service hostname to loopback; no system DNS or hosts-file changes.
 const endpoint=`http://${hostname}:${port}`;
 const agent=new Agent({autoSelectFamily:false,lookup:(_hostname,_options,callback)=>callback(null,'127.0.0.1',4)});
 const options={endpoint,region:'us-east-1',forcePathStyle:true,requestHandler:{httpAgent:agent}};
 const status=(path:string,headers:Record<string,string>={})=>new Promise<number>((resolve,reject)=>{
  const req=request(`${endpoint}${path}`,{agent,headers},res=>{res.resume();resolve(res.statusCode!);});req.on('error',reject);req.end();
 });
 const client=new S3Client({...options,requestChecksumCalculation:'WHEN_REQUIRED',credentials:{accessKeyId:'S3RVER',secretAccessKey:'S3RVER'}});
 try{
  let ready=false;for(let i=0;i<100;i++){try{ready=(await fetch(`${url}/health`)).ok;if(ready)break;}catch{}await new Promise(r=>setTimeout(r,30));}assert.ok(ready,errors);
  await client.send(new CreateBucketCommand({Bucket:'private-test'}));await client.send(new PutObjectCommand({Bucket:'private-test',Key:'images/sheet',Body:Buffer.from('synthetic image'),ContentType:'application/octet-stream'}));const result=await client.send(new GetObjectCommand({Bucket:'private-test',Key:'images/sheet'}));assert.equal(await result.Body!.transformToString(),'synthetic image');
  for(const path of ['/private-test','/private-test/images/sheet'])assert.equal(await status(path),403);
  const date=new Date().toISOString().replace(/[-:]|\.\d{3}/g,'');const forged=`AWS4-HMAC-SHA256 Credential=S3RVER/${date.slice(0,8)}/us-east-1/s3/aws4_request, SignedHeaders=host;x-amz-date, Signature=${'0'.repeat(64)}`;
  assert.equal(await status('/private-test/images/sheet',{authorization:forged,'x-amz-date':date,'x-amz-content-sha256':'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'}),403);
  const badClient=new S3Client({...options,credentials:{accessKeyId:'S3RVER',secretAccessKey:'wrong'}});
  try{await assert.rejects(badClient.send(new GetObjectCommand({Bucket:'private-test',Key:'images/sheet'})),(error:unknown)=>(error as {$metadata?:{httpStatusCode:number}}).$metadata?.httpStatusCode===403);}finally{badClient.destroy();}
 }finally{client.destroy();agent.destroy();child.kill('SIGTERM');await new Promise<void>(r=>child.once('exit',()=>r()));}
});
}
