import pg from 'pg';
import {drizzle} from 'drizzle-orm/node-postgres';
import {sql} from 'drizzle-orm';
export const owner=process.env.OWNER||'admissions';
if(!['admissions','credentials','assessment','simulator','serving','delivery'].includes(owner)) throw new Error('Invalid service owner');
export const pool=new pg.Pool({connectionString:process.env.DATABASE_URL||`postgres://${owner}:local-${owner}@localhost:5432/${owner}`,max:8});
export const db=drizzle(pool);
export async function transaction<T>(fn:(c:pg.PoolClient)=>Promise<T>):Promise<T>{
 const c=await pool.connect();try{await c.query('BEGIN');const result=await fn(c);await c.query('COMMIT');return result;}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
export async function ready(){await db.execute(sql`select 1`);}
