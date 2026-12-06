// Local-only S3 filesystem service. S3rver does not verify SigV4, so enforce
// authenticated HMAC signatures before its router. No host port is published.
const S3rver=require('s3rver');
const {createHash,createHmac,timingSafeEqual}=require('node:crypto');
const hash=s=>createHash('sha256').update(s).digest('hex');
const mac=(key,data)=>createHmac('sha256',key).update(data).digest();
const encode=s=>encodeURIComponent(s).replace(/[!'()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase());
function validSignature(ctx){
 const header=ctx.get('authorization');
 const m=/^AWS4-HMAC-SHA256 Credential=S3RVER\/(\d{8})\/([a-z0-9-]+)\/s3\/aws4_request, SignedHeaders=([a-z0-9;-]+), Signature=([a-f0-9]{64})$/.exec(header);
 if(!m)return false;
 const [,day,region,signed,signature]=m,date=ctx.get('x-amz-date');
 const instant=/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(date);
 if(!instant||date.slice(0,8)!==day)return false;
 const timestamp=Date.UTC(...[Number(instant[1]),Number(instant[2])-1,...instant.slice(3).map(Number)]);
 if(Math.abs(Date.now()-timestamp)>15*60*1000)return false;
 const names=signed.split(';');
 if(!names.includes('host')||!names.includes('x-amz-date'))return false;
 const url=new URL(ctx.req.url,'http://local');
 const uri=url.pathname.split('/').map(p=>encode(decodeURIComponent(p))).join('/');
 const query=[...url.searchParams].map(([k,v])=>[encode(k),encode(v)]).sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:a[1]<b[1]?-1:a[1]>b[1]?1:0).map(p=>p.join('=')).join('&');
 const headers=names.map(n=>`${n}:${ctx.get(n).trim().replace(/\s+/g,' ')}\n`).join('');
 const payload=ctx.get('x-amz-content-sha256');
 if(!/^[a-f0-9]{64}$/.test(payload))return false;
 const canonical=[ctx.method,uri,query,headers,signed,payload].join('\n');
 const scope=`${day}/${region}/s3/aws4_request`;
 const stringToSign=['AWS4-HMAC-SHA256',date,scope,hash(canonical)].join('\n');
 const key=mac(mac(mac(mac('AWS4S3RVER',day),region),'s3'),'aws4_request');
 return timingSafeEqual(mac(key,stringToSign),Buffer.from(signature,'hex'));
}
// SDK clients use path-style buckets; Docker service names are not bucket names.
const server=new S3rver({address:process.env.OBJECT_ADDRESS||'0.0.0.0',port:Number(process.env.OBJECT_PORT||9000),directory:process.env.OBJECT_DIRECTORY||'/objects',silent:true,vhostBuckets:false});
server.middleware.unshift(async(ctx,next)=>{
 if(ctx.path==='/health'){ctx.body='ready';return;}
 let valid=false;try{valid=validSignature(ctx);}catch{}
 if(!valid){ctx.status=403;ctx.body='AccessDenied';return;}
 await next();
});
server.run().then(()=>console.log('Private local S3 listening')).catch(e=>{console.error(e);process.exit(1);});
