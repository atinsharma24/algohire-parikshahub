import {request as httpRequest} from 'node:http';
import {request as httpsRequest} from 'node:https';

export async function interruptUpload(url:URL,token:string,image:Uint8Array){
 const prefix=image.subarray(0,Math.floor(image.length/2));
 if(!prefix.length)throw new Error('Need at least two bytes to interrupt an image');
 const send=url.protocol==='https:'?httpsRequest:httpRequest;
 await new Promise<void>((resolve,reject)=>{
  let interrupted=false;
  const req=send(url,{
   method:'PUT',
   headers:{
    authorization:`Bearer ${token}`,
    'content-type':'application/octet-stream',
    'content-length':image.length,
    expect:'100-continue'
   },
   signal:AbortSignal.timeout(10000)
  });
  req.once('continue',()=>req.write(prefix,error=>{
   if(error){req.destroy(error);return;}
   interrupted=true;
   req.destroy();
  }));
  req.on('error',error=>{if(!interrupted)reject(error);});
  req.once('close',()=>interrupted?resolve():reject(new Error('Connection closed before the partial image was sent')));
  req.once('response',res=>{
   res.resume();
   reject(new Error(`HTTP ${res.statusCode} before the upload was interrupted`));
   req.destroy();
  });
  req.flushHeaders();
 });
 return prefix.length;
}
