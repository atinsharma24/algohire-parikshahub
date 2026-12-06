import assert from 'node:assert/strict';
export const admissions=process.env.ADMISSIONS_URL||'http://localhost:3001';
export const credentials=process.env.CREDENTIALS_URL||'http://localhost:3002';
export const assessment=process.env.ASSESSMENT_URL||'http://localhost:3003';
export const serving=process.env.SERVING_URL||'http://localhost:3004';
export const gateway=process.env.GATEWAY_URL||'http://localhost:3010';
export const pause=(ms:number)=>new Promise(r=>setTimeout(r,ms));
export async function request(base:string,path:string,token='local-admin',body?:unknown,method?:string){
 const response=await fetch(`${base}${path}`,{method:method||(body===undefined?'GET':'POST'),headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
 const text=await response.text();assert.ok(response.ok,`${base}${path}: HTTP ${response.status} ${text}`);return text?JSON.parse(text):{};
}
export async function until<T>(read:()=>Promise<T>,accept:(value:T)=>boolean,label:string,ms=120000){const deadline=Date.now()+ms;let last:T|undefined;while(Date.now()<deadline){last=await read();if(accept(last))return last;await pause(300);}throw new Error(`${label} timeout; last=${JSON.stringify(last).slice(0,3000)}`);}
