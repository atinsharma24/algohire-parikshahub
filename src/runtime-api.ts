import type express from 'express';
import {z} from 'zod';
import {pool} from './db.js';
import {admin} from './http.js';
export function runtimeApi(app:express.Express){
 app.get('/admin/jobs',admin,async(_req,res)=>res.json({jobs:(await pool.query('SELECT * FROM jobs ORDER BY created_at,id')).rows,alerts:(await pool.query('SELECT * FROM alerts ORDER BY created_at')).rows,faults:(await pool.query('SELECT * FROM faults')).rows}));
 app.post('/admin/faults',admin,async(req,res)=>{const b=z.object({kind:z.enum(['card','score','ingest','allocate']),point:z.enum(['afterUpload','afterRead','afterCompute','afterCommit']),remaining:z.number().int().min(0).max(1)}).parse(req.body);await pool.query('INSERT INTO faults(kind,point,remaining) VALUES($1,$2,$3) ON CONFLICT(kind) DO UPDATE SET point=$2,remaining=$3,hits=0,last_job=NULL',[b.kind,b.point,b.remaining]);res.json({armed:b.remaining===1});});
 app.post('/admin/clock',admin,async(req,res)=>{const b=z.object({at:z.iso.datetime().nullable()}).parse(req.body);await pool.query('UPDATE business_clock SET frozen_at=$1',[b.at]);res.json({at:b.at});});
}
