import {pool,owner,transaction} from './db.js';
try{if(owner==='admissions')await transaction(async c=>{
 for(let i=1;i<=12;i++)await c.query('INSERT INTO candidates(id,token,applied_at,preferences,ground,scribe) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING',[`demo-${i}`,`demo-token-${i}`,`2026-12-01T00:${String(i).padStart(2,'0')}:00Z`,JSON.stringify(['north','south','east']),i%4===0,i%6===0]);
 for(let i=1;i<=18;i++)await c.query('INSERT INTO seats VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING',[`seat-${String(i).padStart(3,'0')}`,i<=12?'centre-A':'centre-B',`shift-${(i-1)%3+1}`,i<=12?'north':'south',i%2===0,i%3===0]);
});console.log(`${owner}: seed complete`);}finally{await pool.end();}
