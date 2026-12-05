import {randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {owner} from './db.js';
export async function emit(c:PoolClient,type:string,data:unknown,traceId:string){const id=randomUUID();const event={id,type,version:1,producer:owner,occurredAt:new Date().toISOString(),traceId,data};await c.query('INSERT INTO outbox(id,type,payload) VALUES($1,$2,$3)',[id,type,event]);return id;}
