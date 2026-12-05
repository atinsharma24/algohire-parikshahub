import {createServer, type IncomingMessage, type ServerResponse} from 'node:http';
export interface ChargeStore {charge(key:string,candidateId:string):Promise<void>;get(key:string):Promise<unknown>;schedule?(key:string):Promise<void>;advance?():Promise<void>;ledger?():Promise<unknown>}
// Storage is injected so the same real HTTP interface can be tested without pretending a DB exists.
export function gatewayServer(store:ChargeStore,secret:string){return createServer(async(req:IncomingMessage,res:ServerResponse)=>{
 try{
  if(req.url==='/health'){res.end('ready');return;}
  if(req.headers.authorization!==`Bearer ${secret}`){res.writeHead(401).end();return;}
  const url=new URL(req.url||'/', 'http://local');
  if(req.method==='GET'&&url.pathname==='/ledger'&&store.ledger){res.setHeader('Content-Type','application/json');res.end(JSON.stringify(await store.ledger()));return;}
  if(req.method==='POST'&&url.pathname==='/advance-hour'&&store.advance){await store.advance();res.end('{}');return;}
  if(req.method==='POST'&&url.pathname.startsWith('/callbacks/')&&store.schedule){await store.schedule(decodeURIComponent(url.pathname.slice(11)));res.end('{}');return;}
  if(req.method==='POST'&&url.pathname==='/charge'){
   let body='';for await(const chunk of req){body+=chunk;if(body.length>4096)throw new Error('Body too large');}
   const {key,candidateId,timeout}=JSON.parse(body);
   if(typeof key!=='string'||typeof candidateId!=='string'||!key||!candidateId)throw new Error('Invalid charge');
   await store.charge(key,candidateId);
   // Provider has accepted the charge, but its response is lost.
   if(timeout){req.socket.destroy();return;}
   res.setHeader('Content-Type','application/json');res.end(JSON.stringify({status:'success',key,candidateId}));return;
  }
  if(req.method==='GET'&&url.pathname.startsWith('/charge/')){
   res.setHeader('Content-Type','application/json');res.end(JSON.stringify(await store.get(decodeURIComponent(url.pathname.slice(8)))));return;
  }
  res.writeHead(404).end();
 }catch{res.writeHead(400).end();}
});}
