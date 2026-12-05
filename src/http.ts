import type {Request,Response,NextFunction} from 'express';
export class HttpError extends Error {constructor(public status:number,message:string){super(message);}}
export const admin=(req:Request,res:Response,next:NextFunction)=>{if(req.headers.authorization!==`Bearer ${process.env.ADMIN_TOKEN||'local-admin'}`){res.sendStatus(401);return;}next();};
export const internal=(req:Request,res:Response,next:NextFunction)=>{if(req.headers.authorization!==`Bearer ${process.env.INTERNAL_TOKEN||'local-internal'}`){res.sendStatus(401);return;}next();};
// Synthetic demo identities are verified locally; there is no runtime DB call to
// another owner. These are deliberately not production credentials.
export function subject(req:Request){const match=/^Bearer demo-token-(\d+)$/.exec(req.headers.authorization||'');if(!match||Number(match[1])<1||Number(match[1])>12)throw new HttpError(401,'Invalid demo token');return `demo-${Number(match[1])}`;}
