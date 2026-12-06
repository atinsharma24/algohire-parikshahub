import type express from 'express';
import {z} from 'zod';
import {pool,owner,transaction} from './db.js';
import {admin,HttpError} from './http.js';
export function runtimeApi(app:express.Express){
 if(owner!=='delivery')app.get('/admin/jobs',admin,async(_req,res)=>res.json({jobs:(await pool.query('SELECT * FROM jobs ORDER BY created_at,id')).rows,alerts:(await pool.query('SELECT * FROM alerts ORDER BY created_at')).rows,faults:(await pool.query('SELECT * FROM faults')).rows}));
 if(owner!=='delivery')app.post('/admin/faults',admin,async(req,res)=>{const b=z.object({kind:z.enum(['card','score','ingest','allocate']),point:z.enum(['afterUpload','afterRead','afterCompute','afterCommit']),remaining:z.number().int().min(0).max(1)}).parse(req.body);await pool.query('INSERT INTO faults(kind,point,remaining) VALUES($1,$2,$3) ON CONFLICT(kind) DO UPDATE SET point=$2,remaining=$3,hits=0,last_job=NULL',[b.kind,b.point,b.remaining]);res.json({armed:b.remaining===1});});
 app.post('/admin/clock',admin,async(req,res)=>{const b=z.object({at:z.iso.datetime().nullable()}).parse(req.body);await transaction(async c=>{const current=(await c.query('SELECT COALESCE(frozen_at,clock_timestamp()) AS at,clock_timestamp() AS real_at FROM business_clock FOR UPDATE')).rows[0];if(['serving','delivery'].includes(owner)&&(b.at?new Date(b.at):current.real_at)<current.at)throw new HttpError(409,owner==='serving'?'Serving clock cannot move backwards':'Delivery clock cannot move backwards');await c.query('UPDATE business_clock SET frozen_at=$1',[b.at]);});res.json({at:b.at});});
}
