import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {test} from 'node:test';
import {interruptUpload} from '../../scripts/upload-interruption.js';
import {assessmentFixture,board9,fixture} from '../fixtures/assessment.js';

test('partial body then full-image retry across duplicate hubs preserves the first capture',async t=>{
 const sheets=board9();
 const f=await assessmentFixture(t,sheets);
 const interrupted=sheets[4];
 await f.open('hub-a');
 for(const sheet of sheets.slice(0,4))await f.put('hub-a',sheet);
 const missing={received:4,missing:sheets.slice(4).map(sheet=>sheet.entry)};
 const path=f.uploadPath('hub-a',interrupted.entry);
 const prefix=await interruptUpload(new URL(path,f.base),f.internal,interrupted.bytes);
 // Observe actual bytes on the server request before asserting its effects.
 for(let i=0;i<100&&!f.aborts.has(path);i++)await delay(10);
 assert.equal(f.aborts.get(path),prefix);
 assert.deepEqual(await f.session('hub-a'),missing);
 const sheetId=interrupted.entry.sheetId;
 assert.equal((await f.pool.query('SELECT id FROM sheets WHERE id=$1',[sheetId])).rowCount,0);
 assert.equal((await f.pool.query('SELECT sheet_id FROM upload_receipts WHERE sheet_id=$1',[sheetId])).rowCount,0);
 assert.equal((await f.pool.query("SELECT id FROM jobs WHERE kind='ingest' AND effect_key=$1",[sheetId])).rowCount,0);

 assert.match((await f.put('hub-a',{...interrupted,bytes:interrupted.bytes.subarray(0,prefix)},422)).error,/SHA256 mismatch/);
 assert.deepEqual(await f.session('hub-a'),missing);
 for(const sheet of sheets.slice(4))await f.put('hub-a',sheet);
 await f.open('hub-b');
 for(let repeat=0;repeat<2;repeat++)for(const sheet of sheets)await f.put('hub-b',sheet);
 for(const hub of ['hub-a','hub-b'])assert.deepEqual(await f.session(hub),{received:9,missing:[]});

 const changed=fixture(5,interrupted.entry.shift,interrupted.answers.map((answer,i)=>i===0?'A':answer));
 await f.open('conflict',[changed.entry]);
 assert.deepEqual(await f.put('conflict',changed,409),{accepted:false,sha256:changed.entry.sha256});
 await f.open('conflict',[interrupted.entry],409);
 assert.deepEqual(await f.session('conflict'),{received:0,missing:[changed.entry]});
 assert.equal(await f.drain('ingest'),9);
 const stored=(await f.pool.query('SELECT digest,answers FROM sheets WHERE id=$1',[sheetId])).rows[0];
 assert.deepEqual(stored,{digest:interrupted.entry.sha256,answers:interrupted.answers});
 assert.equal((await f.pool.query('SELECT id FROM sheets')).rowCount,9);
 assert.equal((await f.pool.query("SELECT id FROM outbox WHERE type='SheetCaptured'")).rowCount,9);
 assert.deepEqual((await f.pool.query('SELECT sheet_id,digest,session_id,reason FROM sheet_conflicts')).rows,[{
  sheet_id:sheetId,digest:changed.entry.sha256,session_id:'conflict',reason:'Logical identity/content conflict'
 }]);
 t.diagnostic(JSON.stringify({fixture:'board9',namespace:f.schema,traceId:f.traceId,
  identityDigest:f.identityDigest,declaredBytes:interrupted.bytes.length,receivedBeforeAbort:prefix,
  shortBodyStatus:422,sheets:9,duplicatePasses:2,conflicts:1}));
});
