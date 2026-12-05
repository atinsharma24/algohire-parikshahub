import {Redis} from 'ioredis';
export const cache=new Redis(process.env.REDIS_URL||'redis://localhost:6379',{maxRetriesPerRequest:1,lazyConnect:true,enableOfflineQueue:false,connectTimeout:500});
cache.on('error',()=>{});
// Cache immutable artifact bytes only. Authorization and the active-generation
// pointer are checked in PostgreSQL first, so Redis cannot revive an old card.
export async function cachedBytes(key:string,load:()=>Promise<Uint8Array>){
 try{if(cache.status==='wait')await cache.connect();const hit=await cache.getBuffer(key);if(hit)return hit;}catch{/* disposable cache; use object storage */}
 const bytes=Buffer.from(await load());try{await cache.set(key,bytes,'EX',300);}catch{/* no correctness dependency */}return bytes;
}
