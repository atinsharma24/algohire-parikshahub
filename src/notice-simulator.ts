import express from 'express';
import type {PoolClient} from 'pg';
import {randomUUID} from 'node:crypto';
import {z, ZodError} from 'zod';
import {pool, transaction} from './db.js';
import {admin, internal, HttpError} from './http.js';
import {noticeSubmission, noticeReceipt, providerKey, defaultOutcome, localSimulatorUrl} from './notice-contract.js';
import {sleep} from './jobs.js';

export async function submitSimulatedNotice(c: PoolClient, raw: unknown) {
  const body = noticeSubmission.parse(raw);
  if (body.key !== providerKey(body.revision, body.candidateId, body.channel)) throw new HttpError(409, 'Provider key content conflict');
  // All processes share this row lock. Duplicate requests bypass quota consumption.
  const limit = (await c.query('SELECT per_second FROM notice_vendor_limits WHERE channel=$1 FOR UPDATE', [body.channel])).rows[0].per_second;
  const prior = (await c.query('SELECT * FROM notice_vendor_operations WHERE provider_key=$1', [body.key])).rows[0];
  if (prior) {
    if (prior.channel !== body.channel || prior.revision !== body.revision || prior.candidate_id !== body.candidateId) throw new HttpError(409, 'Provider key reused');
    await c.query('UPDATE notice_vendor_operations SET submits=submits+1 WHERE provider_key=$1', [body.key]);
    return {status: prior.outcome === 'rejected' ? 'rejected' : 'accepted', key: body.key, firstAck: 'normal'};
  }
  const {at} = (await c.query('SELECT COALESCE(frozen_at,clock_timestamp()) AS at FROM notice_sim_clock FOR SHARE')).rows[0];
  const window = (await c.query(`SELECT count(*)::int AS count,min(accepted_at)+interval '1 second' AS retry_at
    FROM notice_vendor_operations WHERE channel=$1 AND accepted_at>$2::timestamptz-interval '1 second'`, [body.channel, at])).rows[0];
  if (window.count >= limit) return {status: 'limited', key: body.key, retryAt: window.retry_at.toISOString(), firstAck: 'normal'};
  const fixture = (await c.query('SELECT * FROM notice_vendor_fixtures WHERE provider_key=$1', [body.key])).rows[0];
  const outcome = fixture?.outcome || defaultOutcome(body.candidateId, body.channel);
  await c.query(`INSERT INTO notice_vendor_operations(provider_key,channel,revision,candidate_id,accepted_at,outcome)
    VALUES($1,$2,$3,$4,$5,$6)`, [body.key, body.channel, body.revision, body.candidateId, outcome === 'rejected' ? null : at, outcome]);
  if (outcome === 'delivered') {
    const delay = fixture?.delay_ms ?? (body.channel === 'whatsapp' ? 30000 : 0);
    await c.query(`INSERT INTO notice_vendor_receipts(id,provider_key,delivered_at,due_at)
      VALUES($1,$2,$3,$3::timestamptz+make_interval(secs=>$4))`, [randomUUID(), body.key, at, delay / 1000]);
  }
  // Silent drops and deliveries have identical application-facing acceptance.
  return {status: outcome === 'rejected' ? 'rejected' : 'accepted', key: body.key, firstAck: fixture?.first_ack || 'normal'};
}

export async function deliverNoticeReceipts() {
  const target = localSimulatorUrl(process.env.DELIVERY_URL || 'http://delivery:3005');
  const rows = (await pool.query(`SELECT r.* FROM notice_vendor_receipts r,notice_sim_clock c
    WHERE r.copies_left>0 AND r.due_at<=COALESCE(c.frozen_at,clock_timestamp())
      AND r.retry_after<=clock_timestamp() ORDER BY r.due_at,r.id LIMIT 100`)).rows;
  for (const row of rows) {
    // Competing callback workers may redeliver the same receipt. The receiver deduplicates its ID.
    const receipt = noticeReceipt.parse({id: row.id, key: row.provider_key, deliveredAt: row.delivered_at.toISOString(), status: 'delivered'});
    try {
      const response = await fetch(target + '/notices/receipt', {method: 'POST',
        headers: {authorization: `Bearer ${process.env.INTERNAL_TOKEN || 'local-internal'}`, 'content-type': 'application/json'},
        body: JSON.stringify(receipt), signal: AbortSignal.timeout(2000)});
      if (response.ok) await pool.query('UPDATE notice_vendor_receipts SET copies_left=GREATEST(0,copies_left-1) WHERE id=$1', [row.id]);
      else await pool.query("UPDATE notice_vendor_receipts SET retry_after=clock_timestamp()+interval '1 second' WHERE id=$1", [row.id]);
    } catch {
      await pool.query("UPDATE notice_vendor_receipts SET retry_after=clock_timestamp()+interval '1 second' WHERE id=$1", [row.id]);
    }
  }
}
const noticeFixtureConfig = z.object({fixtures: z.array(z.object({key: noticeSubmission.shape.key,
  outcome: z.enum(['delivered','dropped','rejected']), delayMs: z.number().int().min(0).max(3600000),
  firstAck: z.enum(['normal','lost','slow'])}).strict()).max(10000),
  smsPerSecond: z.number().int().min(1).max(100).default(100),
  whatsappPerSecond: z.number().int().min(1).max(10000).default(500)}).strict();
export async function configureNoticeFixtures(c: PoolClient, b: z.infer<typeof noticeFixtureConfig>) {
  await c.query('SELECT channel FROM notice_vendor_limits ORDER BY channel FOR UPDATE');
  if ((await c.query('SELECT 1 FROM notice_vendor_operations LIMIT 1')).rowCount) throw new HttpError(409, 'Fixtures require an unused simulator');
  for (const f of b.fixtures) await c.query(`INSERT INTO notice_vendor_fixtures VALUES($1,$2,$3,$4)
    ON CONFLICT(provider_key) DO UPDATE SET outcome=$2,delay_ms=$3,first_ack=$4`, [f.key, f.outcome, f.delayMs, f.firstAck]);
  await c.query(`UPDATE notice_vendor_limits
    SET per_second=CASE channel WHEN 'sms' THEN $1::integer ELSE $2::integer END`,
    [b.smsPerSecond, b.whatsappPerSecond]);
}
export function noticeSimulatorApp() {
  const app = express();
  app.use(express.json({limit: '32kb'}));
  app.use((_req, res, next) => {res.setHeader('Cache-Control', 'no-store'); next();});
  app.get('/health', async (_req, res) => {await pool.query('SELECT 1'); res.json({simulator: true});});
  app.post('/notices', internal, async (req, res) => {
    const result = await transaction(c => submitSimulatedNotice(c, req.body));
    if (result.firstAck === 'lost') {req.socket.destroy(); return;}
    if (result.firstAck === 'slow') await sleep(3000);
    if (result.status === 'limited') {res.status(429).json({status: 'limited', retryAt: result.retryAt}); return;}
    res.status(result.status === 'rejected' ? 422 : 202).json({status: result.status, key: result.key});
  });
  // Oracle and fixture endpoints are admin-only and are never read by delivery workers.
  app.get('/admin/notices', admin, async (_req, res) => res.json({
    operations: (await pool.query('SELECT * FROM notice_vendor_operations ORDER BY provider_key')).rows,
    receipts: (await pool.query('SELECT * FROM notice_vendor_receipts ORDER BY id')).rows,
    limits: (await pool.query('SELECT * FROM notice_vendor_limits ORDER BY channel')).rows,
    clock: (await pool.query('SELECT COALESCE(frozen_at,clock_timestamp()) AS at FROM notice_sim_clock')).rows[0].at
  }));
  app.post('/admin/notice-clock', admin, async (req, res) => {
    const {at} = z.object({at: z.iso.datetime()}).strict().parse(req.body);
    await transaction(async c => {
      const current = (await c.query('SELECT COALESCE(frozen_at,clock_timestamp()) AS at FROM notice_sim_clock FOR UPDATE')).rows[0].at;
      if (new Date(at) < current) throw new HttpError(409, 'Simulator clock cannot move backwards');
      await c.query('UPDATE notice_sim_clock SET frozen_at=$1', [at]);
    });
    res.json({at});
  });
  app.post('/admin/notice-fixtures', admin, async (req, res) => {
    const b = noticeFixtureConfig.parse(req.body);
    await transaction(c => configureNoticeFixtures(c, b));
    res.json({configured: true});
  });
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const status = error instanceof HttpError ? error.status : error instanceof ZodError ? 400 : 500;
    res.status(status).json({error: status < 500 ? String(error) : 'Simulator error'});
  });
  return app;
}
export async function noticeSimulatorWorker() {
  while (true) {
    try {await deliverNoticeReceipts();} catch (error) {console.error('notice callbacks', String(error));}
    await sleep(100);
  }
}
