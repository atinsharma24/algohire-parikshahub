import type express from 'express';
import type {PoolClient} from 'pg';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {pool, transaction} from './db.js';
import {admin, internal, HttpError} from './http.js';
import {sleep} from './jobs.js';
import {identityDigest} from './result-contract.js';
import {noticePage, noticeReceipt, noticeSubmission, noticeChannel, syntheticCandidate,
  providerKey, localSimulatorUrl, type NoticeChannel} from './notice-contract.js';

const clockSql = 'SELECT COALESCE(frozen_at,clock_timestamp()) AS at FROM business_clock';
async function businessTime(c: PoolClient): Promise<Date> {return (await c.query(clockSql)).rows[0].at;}
export async function acceptNoticePage(c: PoolClient, raw: unknown, traceId: string) {
  const page = noticePage.parse(raw);
  await c.query(`INSERT INTO notice_releases VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
    [page.revision, page.publishAt, page.expectedCount, page.identityDigest]);
  const prior = (await c.query('SELECT * FROM notice_releases WHERE revision=$1 FOR UPDATE', [page.revision])).rows[0];
  if (prior.publish_at.getTime() !== Date.parse(page.publishAt) || prior.expected_count !== page.expectedCount || prior.identity_digest !== page.identityDigest) {
    throw new Error('Conflicting immutable notification release');
  }
  await c.query(`INSERT INTO notice_intents(revision,candidate_id,trace_id,created_at)
    SELECT $1,unnest($2::text[]),$3,$4 ON CONFLICT DO NOTHING`, [page.revision, page.candidates, traceId, page.releasedAt]);
  const count = Number((await c.query('SELECT count(*) AS count FROM notice_intents WHERE revision=$1', [page.revision])).rows[0].count);
  if (count > page.expectedCount) throw new Error('Notification audience overflow');
}
async function eligible(c: PoolClient, id: string, channel: NoticeChannel) {
  return !!(await c.query(`SELECT 1 FROM notice_contacts WHERE candidate_id=$1 AND channel=$2 AND eligible AND consent`, [id, channel])).rowCount;
}
async function confirmed(c: PoolClient, revision: number, id: string) {
  return !!(await c.query(`SELECT 1 FROM notice_receipts r JOIN notice_operations o USING(provider_key)
    WHERE o.revision=$1 AND o.candidate_id=$2 LIMIT 1`, [revision, id])).rowCount;
}
async function createOperation(c: PoolClient, revision: number, id: string, channel: NoticeChannel, at: Date) {
  await c.query(`INSERT INTO notice_operations(provider_key,revision,candidate_id,channel,created_at,available_at)
    VALUES($1,$2,$3,$4,$5,$5) ON CONFLICT(revision,candidate_id,channel) DO NOTHING`, [providerKey(revision, id, channel), revision, id, channel, at]);
}
export async function planNotice(c: PoolClient) {
  const at = await businessTime(c);
  const intent = (await c.query(`SELECT i.* FROM notice_intents i JOIN notice_releases r USING(revision)
    WHERE i.planned_at IS NULL AND r.publish_at<=$1 ORDER BY i.revision,i.candidate_id
    LIMIT 1 FOR UPDATE OF i SKIP LOCKED`, [at])).rows[0];
  if (!intent) return false;
  const channel = await eligible(c, intent.candidate_id, 'sms') ? 'sms'
    : await eligible(c, intent.candidate_id, 'whatsapp') ? 'whatsapp' : undefined;
  if (channel) await createOperation(c, intent.revision, intent.candidate_id, channel, at);
  await c.query('UPDATE notice_intents SET planned_at=$3,route_reason=$4 WHERE revision=$1 AND candidate_id=$2',
    [intent.revision, intent.candidate_id, at, channel ? `initial ${channel}` : 'no eligible consented channel']);
  return true;
}
export async function planFallback(c: PoolClient) {
  const at = await businessTime(c);
  const intent = (await c.query(`SELECT i.* FROM notice_intents i WHERE EXISTS (
    SELECT 1 FROM notice_operations o WHERE o.revision=i.revision AND o.candidate_id=i.candidate_id
    AND o.channel='sms' AND o.fallback_decided_at IS NULL AND o.state IN ('accepted','failed','cancelled')
    AND o.receipt_due_at<=$1) ORDER BY i.revision,i.candidate_id LIMIT 1 FOR UPDATE OF i SKIP LOCKED`, [at])).rows[0];
  if (!intent) return false;
  const reached = await confirmed(c, intent.revision, intent.candidate_id);
  const allowed = await eligible(c, intent.candidate_id, 'whatsapp');
  if (!reached && allowed) await createOperation(c, intent.revision, intent.candidate_id, 'whatsapp', at);
  await c.query(`UPDATE notice_operations SET fallback_decided_at=$3
    WHERE revision=$1 AND candidate_id=$2 AND channel='sms'`, [intent.revision, intent.candidate_id, at]);
  return true;
}
export type NoticeClaim = {provider_key: string; revision: number; candidate_id: string; channel: NoticeChannel;
  lease_token: string; attemptId: string; trace_id: string};
export async function claimNotice(c: PoolClient): Promise<NoticeClaim | undefined> {
  const at = await businessTime(c);
  // Every operation/receipt mutation first locks its intent. Two workers can race safely.
  const intent = (await c.query(`SELECT i.* FROM notice_intents i JOIN notice_releases r USING(revision)
    WHERE r.publish_at<=$1 AND EXISTS (SELECT 1 FROM notice_operations o JOIN notice_throttle t USING(channel)
      WHERE o.revision=i.revision AND o.candidate_id=i.candidate_id AND o.available_at<=$1 AND t.retry_at<=$1
        AND (o.state='queued' OR (o.state='sending' AND o.lease_until<=clock_timestamp())))
    ORDER BY i.revision,i.candidate_id LIMIT 1 FOR UPDATE OF i SKIP LOCKED`, [at])).rows[0];
  if (!intent) return;
  const op = (await c.query(`SELECT o.* FROM notice_operations o JOIN notice_throttle t USING(channel)
    WHERE revision=$1 AND candidate_id=$2 AND available_at<=$3 AND t.retry_at<=$3
    AND (state='queued' OR (state='sending' AND lease_until<=clock_timestamp()))
    ORDER BY created_at,channel LIMIT 1`, [intent.revision, intent.candidate_id, at])).rows[0];
  // A completion for another intent can advance the shared throttle between reads.
  if (!op) return;
  if (await confirmed(c, op.revision, op.candidate_id) || !await eligible(c, op.candidate_id, op.channel)) {
    await c.query(`UPDATE notice_operations SET state='cancelled',closed_at=$2,receipt_due_at=$2,
      last_reason='already reached or consent/eligibility withdrawn',lease_token=NULL,lease_until=NULL WHERE provider_key=$1`, [op.provider_key, at]);
    return;
  }
  if (op.tries >= 5) {
    await c.query(`UPDATE notice_operations SET state='failed',closed_at=$2,receipt_due_at=$2,
      last_reason='submission retry limit exhausted; acceptance may be unknown',lease_token=NULL,lease_until=NULL WHERE provider_key=$1`, [op.provider_key, at]);
    return;
  }
  const token = randomUUID(), attemptId = randomUUID();
  await c.query(`UPDATE notice_operations SET state='sending',tries=tries+1,lease_token=$2,
    lease_until=clock_timestamp()+interval '15 seconds' WHERE provider_key=$1`, [op.provider_key, token]);
  await c.query('INSERT INTO notice_attempts(id,provider_key,started_at) VALUES($1,$2,$3)', [attemptId, op.provider_key, at]);
  return {...op, lease_token: token, attemptId, trace_id: intent.trace_id};
}
export async function recordNoticeReceipt(c: PoolClient, raw: unknown) {
  const receipt = noticeReceipt.parse(raw);
  const op = (await c.query('SELECT * FROM notice_operations WHERE provider_key=$1', [receipt.key])).rows[0];
  if (!op) throw new HttpError(404, 'Unknown provider key');
  await c.query('SELECT 1 FROM notice_intents WHERE revision=$1 AND candidate_id=$2 FOR UPDATE', [op.revision, op.candidate_id]);
  const at = await businessTime(c);
  const release = (await c.query('SELECT publish_at FROM notice_releases WHERE revision=$1', [op.revision])).rows[0];
  if (new Date(receipt.deliveredAt) < release.publish_at || new Date(receipt.deliveredAt) > at) throw new HttpError(409, 'Receipt outside released business time');
  await c.query(`INSERT INTO notice_receipts VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`, [receipt.id, receipt.key, receipt.deliveredAt, at]);
  // Read after the unique insert also detects concurrent UUID reuse across intents.
  const retained = (await c.query('SELECT * FROM notice_receipts WHERE id=$1', [receipt.id])).rows[0];
  if (retained.provider_key !== receipt.key || retained.delivered_at.getTime() !== Date.parse(receipt.deliveredAt)) throw new HttpError(409, 'Receipt identity conflict');
  await c.query(`UPDATE notice_operations SET state='confirmed',lease_token=NULL,lease_until=NULL WHERE provider_key=$1`, [receipt.key]);
  // A positive SMS receipt may arrive between fallback planning and its dispatch.
  await c.query(`UPDATE notice_operations SET state='cancelled',closed_at=$3,last_reason='positive receipt before dispatch'
    WHERE revision=$1 AND candidate_id=$2 AND channel<>$4 AND state='queued'`, [op.revision, op.candidate_id, at, op.channel]);
}

export type SubmitResult = {kind: 'accepted' | 'rejected' | 'unknown' | 'limited'; retryAt?: string; reason?: string};
export async function finishNotice(c: PoolClient, claim: NoticeClaim, result: SubmitResult, receiptSeconds: number) {
  await c.query('SELECT 1 FROM notice_intents WHERE revision=$1 AND candidate_id=$2 FOR UPDATE', [claim.revision, claim.candidate_id]);
  const at = await businessTime(c);
  await c.query(`UPDATE notice_attempts SET finished_at=$2,outcome=$3 WHERE id=$1`, [claim.attemptId, at, result.kind]);
  const op = (await c.query(`SELECT * FROM notice_operations WHERE provider_key=$1
    AND state='sending' AND lease_token=$2 AND lease_until>clock_timestamp()`, [claim.provider_key, claim.lease_token])).rows[0];
  // Receipts can confirm before the submit response. Expired completions cannot change state.
  if (!op) return false;
  if (result.kind === 'limited') {
    const requestedRetry = Date.parse(result.retryAt!);
    if (!Number.isFinite(requestedRetry)) throw new Error('Invalid vendor retry time');
    const retryAt = new Date(Math.max(requestedRetry, at.getTime() + 1));
    await c.query('UPDATE notice_throttle SET retry_at=GREATEST(retry_at,$2) WHERE channel=$1', [op.channel, retryAt]);
    await c.query(`UPDATE notice_operations SET state='queued',tries=tries-1,available_at=$2,
      lease_token=NULL,lease_until=NULL,last_reason='vendor capacity' WHERE provider_key=$1`, [op.provider_key, retryAt]);
  } else if (result.kind === 'accepted') {
    await c.query(`UPDATE notice_operations SET state='accepted',accepted_at=COALESCE(accepted_at,$2),
      receipt_due_at=$2::timestamptz+make_interval(secs=>$3),lease_token=NULL,lease_until=NULL,last_reason=NULL
      WHERE provider_key=$1`, [op.provider_key, at, receiptSeconds]);
  } else {
    const failed = result.kind === 'rejected' || op.tries >= 5;
    await c.query(`UPDATE notice_operations SET state=$2,closed_at=$3,receipt_due_at=$4,
      available_at=$4,lease_token=NULL,lease_until=NULL,last_reason=$5 WHERE provider_key=$1`,
      [op.provider_key, failed ? 'failed' : 'queued', failed ? at : null,
        failed ? at : new Date(at.getTime() + 1000 * 2 ** op.tries), result.reason || result.kind]);
  }
  return true;
}
export async function sendNotice(claim: NoticeClaim, receiptSeconds: number) {
  let result: SubmitResult;
  try {
    const target = localSimulatorUrl(process.env.NOTICE_SIMULATOR_URL || 'http://notice-simulator:3011');
    const body = noticeSubmission.parse({key: claim.provider_key, revision: claim.revision,
      candidateId: claim.candidate_id, channel: claim.channel, template: 'result-available-v1'});
    const response = await fetch(target + '/notices', {method: 'POST',
      headers: {authorization: `Bearer ${process.env.INTERNAL_TOKEN || 'local-internal'}`, 'content-type': 'application/json', 'x-trace-id': claim.trace_id},
      body: JSON.stringify(body), signal: AbortSignal.timeout(2000)});
    if (response.status === 429) {
      const limited = z.object({retryAt: z.iso.datetime()}).parse(await response.json());
      result = {kind: 'limited', retryAt: limited.retryAt};
    } else if (response.status === 202) {
      z.object({status: z.literal('accepted'), key: z.literal(claim.provider_key)}).parse(await response.json());
      result = {kind: 'accepted'};
    } else if (response.status === 422 || response.status === 409) result = {kind: 'rejected', reason: `vendor HTTP ${response.status}`};
    else result = {kind: 'unknown', reason: `vendor HTTP ${response.status}`};
    // Local-only fault switch. Commit proves acceptance occurred before the real process dies.
    if (result.kind === 'accepted') {
      const cut = await pool.query(`UPDATE notice_worker_cut SET hit_at=clock_timestamp(),attempt_id=$2
        WHERE provider_key=$1 AND hit_at IS NULL RETURNING provider_key`, [claim.provider_key, claim.attemptId]);
      if (cut.rowCount) process.kill(process.pid, 'SIGKILL');
    }
  } catch (error) {result = {kind: 'unknown', reason: String(error).slice(0, 500)};}
  await transaction(c => finishNotice(c, claim, result, receiptSeconds));
}
export async function dispatchNoticeBatch(receiptSeconds: number,
  claimNext = () => transaction(claimNotice), send = sendNotice) {
  const claims: NoticeClaim[] = [];
  for (let i = 0; i < 20; i++) {
    try {
      const claim = await claimNext();
      if (claim) claims.push(claim);
    } catch (error) {
      console.error('delivery claim', String(error));
      break;
    }
  }
  await Promise.all(claims.map(claim => send(claim, receiptSeconds)));
  return claims.length;
}
export async function deliveryWorker() {
  const seconds = z.coerce.number().int().min(1).max(3600).parse(process.env.NOTICE_RECEIPT_SECONDS || 60);
  while (true) {
    try {
      // Bounded planning lets sending and timeout reconciliation make progress together.
      for (let i = 0; i < 20; i++) if (!await transaction(planNotice)) break;
      for (let i = 0; i < 20; i++) if (!await transaction(planFallback)) break;
      if (!await dispatchNoticeBatch(seconds)) await sleep(100);
    } catch (error) {console.error('delivery worker', String(error)); await sleep(200);}
  }
}

export async function noticeReport(c: PoolClient, revision: number, cutoff?: string) {
  // A consistent snapshot is supplied by the caller. Receipt evidence retains both times,
  // so a later report can reconstruct what was known at a past business cutoff.
  const release = (await c.query('SELECT * FROM notice_releases WHERE revision=$1', [revision])).rows[0];
  if (!release) throw new HttpError(404, 'No released notice audience');
  const at = cutoff ? new Date(cutoff) : await businessTime(c);
  if (at > await businessTime(c) || at < release.publish_at) throw new HttpError(400, 'Cutoff outside released business time');
  const rows = (await c.query(`SELECT i.candidate_id,i.trace_id,i.planned_at,i.route_reason,
    COALESCE(jsonb_agg(jsonb_build_object('channel',o.channel,'state',o.state,'createdAt',o.created_at,
      'acceptedAt',o.accepted_at,'receiptDueAt',o.receipt_due_at,'closedAt',o.closed_at,'reason',o.last_reason)) FILTER(WHERE o.provider_key IS NOT NULL),'[]') AS operations,
    (SELECT min(nr.observed_at) FROM notice_receipts nr JOIN notice_operations no USING(provider_key)
      WHERE no.revision=i.revision AND no.candidate_id=i.candidate_id) AS confirmed_at,
    (SELECT min(nr.delivered_at) FROM notice_receipts nr JOIN notice_operations no USING(provider_key)
      WHERE no.revision=i.revision AND no.candidate_id=i.candidate_id) AS delivered_at,
    (SELECT min(a.started_at) FROM notice_attempts a JOIN notice_operations no USING(provider_key)
      WHERE no.revision=i.revision AND no.candidate_id=i.candidate_id) AS attempted_at
    FROM notice_intents i LEFT JOIN notice_operations o USING(revision,candidate_id)
    WHERE i.revision=$1 GROUP BY i.revision,i.candidate_id ORDER BY i.candidate_id`, [revision])).rows;
  const candidates = rows.map(row => {
    const ops = row.operations.filter((op: any) => new Date(op.createdAt) <= at);
    let status = 'queued';
    if (row.confirmed_at && row.confirmed_at <= at) status = 'confirmed';
    else if (ops.some((op: any) => op.acceptedAt && new Date(op.acceptedAt) <= at)) status = 'accepted_unconfirmed';
    else if (ops.length && ops.every((op: any) => op.closedAt && new Date(op.closedAt) <= at)) status = 'failed_or_cancelled';
    else if (row.attempted_at && row.attempted_at <= at) status = 'attempted_unconfirmed';
    else if (row.planned_at && row.planned_at <= at && !ops.length) status = 'no_eligible_route';
    return {candidateId: row.candidate_id, traceId: row.trace_id, routeReason: row.route_reason, status, confirmedAt: row.confirmed_at, deliveredAt: row.delivered_at,
      lateConfirmation: !!row.confirmed_at && row.confirmed_at > at, operations: row.operations,
      nextAction: status === 'confirmed' ? 'complete' : 'inspect receipt evidence, consent and available routes'};
  });
  const audienceComplete = rows.length === release.expected_count && identityDigest(rows.map(r => r.candidate_id)) === release.identity_digest;
  return {revision, cutoff: at.toISOString(), expectedCount: release.expected_count, intentCount: rows.length,
    audienceComplete, missingIntents: Math.max(0, release.expected_count - rows.length),
    confirmed: candidates.filter(r => r.status === 'confirmed').length,
    unreached: candidates.filter(r => r.status !== 'confirmed'), candidates};
}
export function deliveryApi(app: express.Express) {
  app.post('/notices/receipt', internal, async (req, res) => {
    await transaction(c => recordNoticeReceipt(c, req.body));
    res.json({recorded: true});
  });
  app.post('/admin/notice-contacts', admin, async (req, res) => {
    const b = z.object({contacts: z.array(z.object({candidateId: syntheticCandidate, channel: noticeChannel,
      eligible: z.boolean(), consent: z.boolean()}).strict()).max(20000)}).strict().parse(req.body);
    await transaction(async c => {
      for (const contact of b.contacts) await c.query(`INSERT INTO notice_contacts VALUES($1,$2,$3,$4)
        ON CONFLICT(candidate_id,channel) DO UPDATE SET eligible=$3,consent=$4`,
        [contact.candidateId, contact.channel, contact.eligible, contact.consent]);
    });
    res.json({recorded: b.contacts.length});
  });
  app.get('/admin/notices/:revision', admin, async (req, res) => {
    const revision = z.coerce.number().int().positive().parse(req.params.revision);
    const cutoff = z.iso.datetime().optional().parse(req.query.cutoff);
    const report = await transaction(async c => {
      await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
      return noticeReport(c, revision, cutoff);
    });
    res.json(report);
  });
  app.get('/admin/notice-ledger', admin, async (_req, res) => res.json({
    operations: (await pool.query('SELECT * FROM notice_operations ORDER BY revision,candidate_id,channel')).rows,
    attempts: (await pool.query('SELECT * FROM notice_attempts ORDER BY started_at,id')).rows,
    receipts: (await pool.query('SELECT * FROM notice_receipts ORDER BY observed_at,id')).rows,
    cuts: (await pool.query('SELECT * FROM notice_worker_cut ORDER BY provider_key')).rows
  }));
  app.post('/admin/notice-cut', admin, async (req, res) => {
    const b = z.object({key: noticeSubmission.shape.key}).strict().parse(req.body);
    await pool.query('INSERT INTO notice_worker_cut(provider_key) VALUES($1) ON CONFLICT DO NOTHING', [b.key]);
    res.json({armed: true});
  });
}
