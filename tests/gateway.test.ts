import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {gatewayServer} from '../src/gateway.ts';
import {feeState} from '../src/domain.ts';
test('scenario 1 partial: real HTTP gateway accepts then loses response; retries and late callback remain one fee',async()=>{
 const charges=new Map<string,{candidateId:string;status:string}>();
 const server=gatewayServer({async charge(key,candidateId){if(!charges.has(key))charges.set(key,{candidateId,status:'success'});},async get(key){return charges.get(key)||{status:'unknown'};}},'test-secret');
 server.listen(0,'127.0.0.1');await once(server,'listening');const addr=server.address();assert.ok(addr&&typeof addr==='object');const url=`http://127.0.0.1:${addr.port}`;
 try{
  const charge=(timeout:boolean)=>fetch(`${url}/charge`,{method:'POST',headers:{authorization:'Bearer test-secret','content-type':'application/json'},body:JSON.stringify({key:'exam-fee:c1',candidateId:'c1',timeout})});
  await assert.rejects(charge(true));assert.equal(charges.size,1);
  const attempts=await Promise.all(Array.from({length:10},()=>charge(false)));assert.ok(attempts.every(r=>r.ok));assert.equal(charges.size,1);
  const status=await fetch(`${url}/charge/${encodeURIComponent('exam-fee:c1')}`,{headers:{authorization:'Bearer test-secret'}});assert.equal((await status.json() as {status:string}).status,'success');
  let state='pending';for(const message of ['success','success','pending','success'])state=feeState(state,message);assert.equal(state,'paid');
  assert.equal((await fetch(`${url}/charge/key`)).status,401);
 }finally{server.closeAllConnections();await new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve()));}
});
