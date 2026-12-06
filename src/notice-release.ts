import type {PoolClient} from 'pg';
import {randomUUID} from 'node:crypto';
import {transaction} from './db.js';
import {emit} from './events.js';
import {noticePage} from './notice-contract.js';
import {sleep} from './jobs.js';

// Polling repairs missed wakeups. Each cursor and its outbox page commit together.
// Result revisions and candidate rows are immutable and atomically staged by serving.
export async function releaseNoticePage(c: PoolClient) {
  await c.query('SELECT pg_advisory_xact_lock(8118)');
  const {at} = (await c.query('SELECT COALESCE(frozen_at,statement_timestamp()) AS at FROM business_clock FOR SHARE')).rows[0];
  await c.query(`INSERT INTO result_notice_dispatch(revision,trace_id)
    SELECT r.revision,COALESCE((SELECT o.payload->>'traceId' FROM outbox o
      WHERE o.type='ResultProjectionPrepared' AND o.payload->'data'->>'revision'=r.revision::text
      ORDER BY o.created_at,o.id LIMIT 1),$1)
    FROM result_revisions r WHERE r.publish_at<=$2
    ON CONFLICT DO NOTHING`, [randomUUID(), at]);
  const dispatch = (await c.query(`SELECT d.*,r.publish_at,r.count,r.identity_digest
    FROM result_notice_dispatch d JOIN result_revisions r USING(revision)
    WHERE NOT d.completed AND r.publish_at<=$1 ORDER BY revision LIMIT 1 FOR UPDATE OF d`, [at])).rows[0];
  if (!dispatch) return false;
  const candidates = (await c.query(`SELECT candidate_id FROM candidate_results
    WHERE revision=$1 AND ($2::text IS NULL OR candidate_id>$2)
    ORDER BY candidate_id LIMIT 100`, [dispatch.revision, dispatch.after_candidate])).rows.map(r => r.candidate_id as string);
  if (!candidates.length) {
    if (dispatch.emitted_count !== dispatch.count) throw new Error('Notification release cohort count mismatch');
    await c.query('UPDATE result_notice_dispatch SET completed=true WHERE revision=$1', [dispatch.revision]);
    return true;
  }
  const data = noticePage.parse({revision: dispatch.revision, publishAt: dispatch.publish_at.toISOString(),
    releasedAt: at.toISOString(), expectedCount: dispatch.count, identityDigest: dispatch.identity_digest, candidates});
  await emit(c, 'ResultNoticeDue', data, dispatch.trace_id);
  await c.query(`UPDATE result_notice_dispatch SET after_candidate=$2,emitted_count=emitted_count+$3
    WHERE revision=$1`, [dispatch.revision, candidates.at(-1), candidates.length]);
  return true;
}
export async function noticeReleaseWorker() {
  while (true) {
    try { if (await transaction(releaseNoticePage)) continue; }
    catch (error) { console.error('notice release', String(error)); }
    await sleep(200);
  }
}
