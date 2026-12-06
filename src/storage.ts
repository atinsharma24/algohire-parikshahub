import {S3Client,CreateBucketCommand,PutObjectCommand,GetObjectCommand} from '@aws-sdk/client-s3';
export const bucket='parikshahub';
export const storage=new S3Client({endpoint:process.env.S3_URL||'http://localhost:9000',region:'us-east-1',forcePathStyle:true,requestChecksumCalculation:'WHEN_REQUIRED',credentials:{accessKeyId:process.env.S3_ACCESS_KEY||'S3RVER',secretAccessKey:process.env.S3_SECRET_KEY||'S3RVER'}});
export async function ensureBucket(){try{await storage.send(new CreateBucketCommand({Bucket:bucket}));}catch(e){if(!['BucketAlreadyOwnedByYou','BucketAlreadyExists'].includes((e as Error).name))throw e;}}
export async function writeObject(key:string,body:Uint8Array,contentType:string){await storage.send(new PutObjectCommand({Bucket:bucket,Key:key,Body:body,ContentType:contentType}));}
export async function writePdf(key:string,body:Uint8Array){await writeObject(key,body,'application/pdf');}
export async function readObject(key:string){const r=await storage.send(new GetObjectCommand({Bucket:bucket,Key:key}));return r.Body!.transformToByteArray();}
export const readPdf=readObject;
