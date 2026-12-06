import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import pg, {type PoolClient} from 'pg';
import {releaseNoticePage} from '../../src/notice-release.js';
import {acceptNoticePage, claimNotice, finishNotice, noticeReport, planFallback, planNotice, recordNoticeReceipt, type NoticeClaim} from '../../src/notices.js';
import {configureNoticeFixtures, submitSimulatedNotice} from '../../src/notice-simulator.js';
import {providerKey} from '../../src/notice-contract.js';
import {identityDigest} from '../../src/result-contract.js';

// Explicit isolated DB opt-in. All fixtures use fresh schemas with their own clocks.
const database = process.env.NOTICE_TEST_DATABASE_URL;
test('durable notification core on PostgreSQL', {skip: !database, timeout: 120000}, async t => {
  const root = new pg.Pool({connectionString: database});
  const suffix = randomUUID().replaceAll('-', '');
  const pools: pg.Pool[] = [];
  const schemas: string[] = [];
  async function schema(kind: string, files: string[]) {
    const name = `notice_${kind}_${suffix}`;
    schemas.push(name);
    await root.query(`CREATE SCHEMA ${name}`);
    const p = new pg.Pool({connectionString: database, options: `-c search_path=${name}`, max: 5});
    pools.push(p);
    for (const file of files) await p.query(await readFile(file, 'utf8'));
    return p;
  }
  async function tx<T>(p: pg.Pool, fn: (c: PoolClient) => Promise<T>) {
    const c = await p.connect();
    try {await c.query('BEGIN'); const value = await fn(c); await c.query('COMMIT'); return value;}
    catch (error) {await c.query('ROLLBACK'); throw error;} finally {c.release();}
  }
  const at = '2027-01-01T10:00:00.000Z';
  const later = (seconds: number) => new Date(Date.parse(at) + seconds * 1000).toISOString();
  try {
    const serving = await schema('serving', ['migrations/serving/0001_runtime.sql','migrations/serving/0002_results.sql','migrations/serving/0003_notice_release.sql']);
    const delivery = await schema('delivery', ['migrations/delivery/0001_notices.sql']);
    const simulator = await schema('simulator', ['migrations/simulator/0003_notices.sql']);
    const ids = Array.from({length: 9}, (_, i) => `fixture-${i + 1}`);
    await serving.query('UPDATE business_clock SET frozen_at=$1', [later(-0.001)]);
    await delivery.query('UPDATE business_clock SET frozen_at=$1', [later(-0.001)]);
    await simulator.query('UPDATE notice_sim_clock SET frozen_at=$1', [at]);
    await serving.query(`INSERT INTO result_revisions(revision,workflow_id,key_version,publish_at,reason,count,identity_digest,normalisation_digest,snapshot_digest,object_key)
      VALUES(1,$1,1,$2,'synthetic release',9,$3,$4,$4,'synthetic')`, [randomUUID(), at, identityDigest(ids), 'a'.repeat(64)]);
    for (const id of ids) await serving.query('INSERT INTO candidate_results VALUES(1,$1,$2)', [id, {candidateId: id}]);
    await t.test('release sweep respects visible committed revisions and repeat pages converge', async () => {
      assert.equal(await tx(serving, releaseNoticePage), false);
      assert.equal((await serving.query("SELECT * FROM outbox WHERE type='ResultNoticeDue'")).rowCount, 0);
      await serving.query('UPDATE business_clock SET frozen_at=$1', [at]);
      assert.equal(await tx(serving, releaseNoticePage), true);
      assert.equal(await tx(serving, releaseNoticePage), true);
      assert.equal(await tx(serving, releaseNoticePage), false);
      const event = (await serving.query("SELECT payload FROM outbox WHERE type='ResultNoticeDue'")).rows[0].payload;
      await tx(delivery, c => acceptNoticePage(c, event.data, event.traceId));
      await tx(delivery, c => acceptNoticePage(c, event.data, randomUUID()));
      await assert.rejects(tx(delivery, c => acceptNoticePage(c, {...event.data, identityDigest: 'b'.repeat(64)}, randomUUID())));
      assert.equal((await delivery.query('SELECT * FROM notice_intents')).rowCount, 9);
      assert.equal(await tx(delivery, planNotice), false);
      await delivery.query('UPDATE business_clock SET frozen_at=$1', [at]);
      for (const id of ids) for (const channel of ['sms','whatsapp']) await delivery.query('INSERT INTO notice_contacts VALUES($1,$2,true,true)', [id, channel]);
      await Promise.all([tx(delivery, planNotice), tx(delivery, planNotice)]);
      while (await tx(delivery, planNotice)) { /* drain remaining audience */ }
      assert.equal((await delivery.query('SELECT * FROM notice_operations')).rowCount, 9);
    });
    await t.test('a release above 10000 recipients drains before the next revision', async () => {
      for (const [revision, count] of [[2, 10_001], [3, 1]]) {
        const cohort = Array.from({length: count}, (_, i) => `large-${revision}-${i + 1}`);
        await tx(serving, async c => {
          const digest = identityDigest(cohort);
          await c.query(`INSERT INTO result_revisions(revision,previous_revision,workflow_id,key_version,publish_at,reason,count,identity_digest,normalisation_digest,snapshot_digest,object_key)
            VALUES($1,$1-1,$2,1,$3,'synthetic release',$4,$5,$5,$5,'synthetic')`,
          [revision, randomUUID(), later(revision), count, digest]);
          await c.query(`INSERT INTO candidate_results
            SELECT $1,id,jsonb_build_object('candidateId',id) FROM unnest($2::text[]) AS ids(id)`, [revision, cohort]);
        });
      }
      await serving.query('UPDATE business_clock SET frozen_at=$1', [later(3)]);
      for (let i = 0; i < 104; i++) assert.equal(await tx(serving, releaseNoticePage), true);
      assert.equal(await tx(serving, releaseNoticePage), false);
      const dispatches = await serving.query('SELECT revision,emitted_count,completed FROM result_notice_dispatch WHERE revision>1 ORDER BY revision');
      assert.deepEqual(dispatches.rows, [
        {revision: 2, emitted_count: 10_001, completed: true}, {revision: 3, emitted_count: 1, completed: true}
      ]);
      const pages = await serving.query(`SELECT payload->'data' AS data FROM outbox WHERE type='ResultNoticeDue'
        AND (payload->'data'->>'revision')::int>1`);
      assert.equal(pages.rows.filter(row => row.data.revision === 2 && row.data.expectedCount === 10_001).length, 101);
      assert.equal(pages.rows.filter(row => row.data.revision === 3 && row.data.expectedCount === 1).length, 1);
    });
    await t.test('simulator fixture configuration persists fixtures and per-channel limits', async () => {
      const fixtures = [
        {key: providerKey(1, 'fixture-1', 'sms'), outcome: 'dropped', delayMs: 0, firstAck: 'normal'},
        {key: providerKey(1, 'fixture-2', 'sms'), outcome: 'delivered', delayMs: 120000, firstAck: 'normal'},
        {key: providerKey(1, 'fixture-3', 'sms'), outcome: 'delivered', delayMs: 61000, firstAck: 'normal'},
      ] as const;
      await tx(simulator, c => configureNoticeFixtures(c, {fixtures: [...fixtures], smsPerSecond: 99, whatsappPerSecond: 499}));
      const stored = await simulator.query(`SELECT provider_key AS key, outcome, delay_ms AS "delayMs", first_ack AS "firstAck"
        FROM notice_vendor_fixtures ORDER BY provider_key`);
      assert.deepEqual(stored.rows, [...fixtures].sort((a, b) => a.key.localeCompare(b.key)));
      const limits = async () => (await simulator.query('SELECT channel,per_second FROM notice_vendor_limits ORDER BY channel')).rows;
      assert.deepEqual(await limits(), [{channel: 'sms', per_second: 99}, {channel: 'whatsapp', per_second: 499}]);
      await tx(simulator, c => configureNoticeFixtures(c, {fixtures: [...fixtures], smsPerSecond: 100, whatsappPerSecond: 500}));
      assert.deepEqual(await limits(), [{channel: 'sms', per_second: 100}, {channel: 'whatsapp', per_second: 500}]);
    });
    const claims: NoticeClaim[] = [];
    await t.test('two workers claim each channel once; acceptance loss reuses a provider key', async () => {
      for (let i = 0; i < 5; i++) {
        const next = await Promise.all([tx(delivery, claimNotice), tx(delivery, claimNotice)]);
        for (const claim of next) if (claim) claims.push(claim);
      }
      assert.equal(claims.length, 9);
      assert.equal(new Set(claims.map(c => c.provider_key)).size, 9);
      for (const claim of claims) {
        const body = {key: claim.provider_key, revision: 1, candidateId: claim.candidate_id, channel: 'sms', template: 'result-available-v1'};
        const accepted = await tx(simulator, c => submitSimulatedNotice(c, body));
        assert.equal(accepted.status, 'accepted');
        if (claim.candidate_id === 'fixture-4') {
          const retry = await tx(simulator, c => submitSimulatedNotice(c, body));
          assert.equal(retry.status, 'accepted');
        }
        if (claim.candidate_id === 'fixture-5') {
          const receipt = (await simulator.query('SELECT * FROM notice_vendor_receipts WHERE provider_key=$1', [claim.provider_key])).rows[0];
          await tx(delivery, c => recordNoticeReceipt(c, {id: receipt.id, key: claim.provider_key, deliveredAt: at, status: 'delivered'}));
        }
        await tx(delivery, c => finishNotice(c, claim, {kind: 'accepted'}, 60));
      }
      assert.equal((await simulator.query('SELECT * FROM notice_vendor_operations')).rowCount, 9);
      assert.equal((await delivery.query("SELECT * FROM notice_operations WHERE state='confirmed'")).rowCount, 1);
    });
    async function receiptsThrough(seconds: number) {
      await simulator.query('UPDATE notice_sim_clock SET frozen_at=$1', [later(seconds)]);
      await delivery.query('UPDATE business_clock SET frozen_at=$1', [later(seconds)]);
      const rows = (await simulator.query('SELECT * FROM notice_vendor_receipts WHERE due_at<=$1 ORDER BY due_at,id', [later(seconds)])).rows;
      for (const row of rows) for (let copy = 0; copy < 2; copy++) await tx(delivery, c => recordNoticeReceipt(c, {
        id: row.id, key: row.provider_key, deliveredAt: row.delivered_at.toISOString(), status: 'delivered'}));
    }
    await t.test('timeout fallback, late cancellation and duplicate receipts preserve exact reach accounting', async () => {
      await receiptsThrough(0);
      const before = await tx(delivery, c => noticeReport(c, 1));
      assert.equal(before.confirmed, 6);
      await delivery.query('UPDATE business_clock SET frozen_at=$1', [later(60)]);
      await Promise.all([tx(delivery, planFallback), tx(delivery, planFallback)]);
      while (await tx(delivery, planFallback)) { /* includes three unresolved SMS */ }
      assert.equal((await delivery.query("SELECT * FROM notice_operations WHERE channel='whatsapp'")).rowCount, 3);
      const cutoff = await tx(delivery, c => noticeReport(c, 1));
      assert.equal(cutoff.confirmed, 6);
      await receiptsThrough(61); // Candidate 3's receipt precedes fallback dispatch.
      for (let i = 0; i < 3; i++) {
        const claim = await tx(delivery, claimNotice);
        if (!claim) continue;
        assert.ok(['fixture-1','fixture-2'].includes(claim.candidate_id));
        await tx(simulator, c => submitSimulatedNotice(c, {key: claim.provider_key, revision: 1, candidateId: claim.candidate_id, channel: 'whatsapp', template: 'result-available-v1'}));
        await tx(delivery, c => finishNotice(c, claim, {kind: 'accepted'}, 60));
      }
      await receiptsThrough(120);
      const final = await tx(delivery, c => noticeReport(c, 1));
      assert.equal(final.audienceComplete, true);
      assert.equal(final.confirmed, 9);
      assert.equal(final.unreached.length, 0);
      const truth = (await simulator.query("SELECT * FROM notice_vendor_operations WHERE outcome='delivered'")).rows;
      assert.equal(truth.length, 10);
      assert.equal(new Set(truth.map(r => r.candidate_id)).size, 9);
      assert.equal((await simulator.query("SELECT * FROM notice_vendor_operations WHERE channel='whatsapp'")).rowCount, 2);
      const historical = await tx(delivery, c => noticeReport(c, 1, later(60)));
      assert.equal(historical.confirmed, 6);
      assert.equal(historical.unreached.length, 3);
      assert.equal((await delivery.query('SELECT * FROM notice_receipts')).rowCount, 10);
      const conflictId = randomUUID();
      const conflicting = await Promise.allSettled([4, 5].map(n => tx(delivery, c => recordNoticeReceipt(c, {
        id: conflictId, key: providerKey(1, `fixture-${n}`, 'sms'), deliveredAt: at, status: 'delivered'}))));
      assert.equal(conflicting.filter(r => r.status === 'fulfilled').length, 1);
      assert.equal(conflicting.filter(r => r.status === 'rejected').length, 1);
    });
    await t.test('rolling cap is shared across two submitters, retries consume no slots, exact four drops in 200', async () => {
      await simulator.query('UPDATE notice_sim_clock SET frozen_at=$1', [later(200)]);
      const submit = (n: number) => tx(simulator, c => submitSimulatedNotice(c, {key: providerKey(2, `cap-${n}`, 'sms'), revision: 2, candidateId: `cap-${n}`, channel: 'sms', template: 'result-available-v1'}));
      const first = await Promise.all(Array.from({length: 200}, (_, i) => submit(i + 1)));
      assert.equal(first.filter(r => r.status === 'accepted').length, 100);
      assert.equal(first.filter(r => r.status === 'limited').length, 100);
      const accepted = (await simulator.query('SELECT candidate_id FROM notice_vendor_operations WHERE revision=2')).rows.map(r => Number(r.candidate_id.slice(4)));
      await Promise.all(accepted.map(n => submit(n)));
      assert.equal((await simulator.query('SELECT * FROM notice_vendor_operations WHERE revision=2')).rowCount, 100);
      await simulator.query('UPDATE notice_sim_clock SET frozen_at=$1', [later(200.999)]);
      const pending = Array.from({length: 200}, (_, i) => i + 1).filter(n => !accepted.includes(n));
      assert.equal((await submit(pending[0])).status, 'limited');
      await simulator.query('UPDATE notice_sim_clock SET frozen_at=$1', [later(201)]);
      await Promise.all(pending.map(n => submit(n)));
      assert.equal((await simulator.query("SELECT * FROM notice_vendor_operations WHERE revision=2 AND outcome='dropped'")).rowCount, 4);
      const violations = await simulator.query(`SELECT a.provider_key FROM notice_vendor_operations a WHERE a.revision=2 AND
        (SELECT count(*) FROM notice_vendor_operations b WHERE b.channel=a.channel AND b.accepted_at>a.accepted_at-interval '1 second' AND b.accepted_at<=a.accepted_at)>100`);
      assert.equal(violations.rowCount, 0);
    });
    await t.test('unreachable candidates remain explicit and expired real leases reject stale completion', async () => {
      const newIds = ['unreached-1','unreached-2','unreached-3'];
      await tx(delivery, c => acceptNoticePage(c, {revision: 2, publishAt: later(120), releasedAt: later(120), expectedCount: 3, identityDigest: identityDigest(newIds), candidates: newIds}, randomUUID()));
      for (const id of newIds.slice(1)) await delivery.query("INSERT INTO notice_contacts VALUES($1,'sms',true,true)", [id]);
      while (await tx(delivery, planNotice)) {}
      const claim = await tx(delivery, claimNotice);
      assert.ok(claim);
      // Advancing only business time cannot expire an operational lease.
      await delivery.query('UPDATE business_clock SET frozen_at=$1', [later(3600)]);
      const other = await tx(delivery, claimNotice);
      assert.ok(other);
      assert.notEqual(other.provider_key, claim.provider_key);
      assert.equal(await tx(delivery, claimNotice), undefined);
      await delivery.query('UPDATE notice_contacts SET consent=false WHERE candidate_id=$1', [other.candidate_id]);
      // Real time passes. No backdating or business-clock lease shortcuts.
      await new Promise(resolve => setTimeout(resolve, 15100));
      assert.equal(await tx(delivery, c => finishNotice(c, claim, {kind: 'accepted'}, 60)), false);
      const reclaimed = await tx(delivery, claimNotice);
      assert.equal(reclaimed?.provider_key, claim.provider_key);
      assert.notEqual(reclaimed?.lease_token, claim.lease_token);
      assert.ok(reclaimed);
      assert.equal(await tx(delivery, c => finishNotice(c, claim, {kind: 'accepted'}, 60)), false);
      await tx(delivery, c => finishNotice(c, reclaimed, {kind: 'rejected', reason: 'synthetic failure'}, 60));
      await tx(delivery, claimNotice); // withdraw other candidate's consent before reclaim
      while (await tx(delivery, planFallback)) {}
      const report = await tx(delivery, c => noticeReport(c, 2));
      assert.equal(report.audienceComplete, true);
      assert.equal(report.confirmed, 0);
      assert.equal(report.unreached.length, 3);
      assert.ok(report.unreached.some(r => r.status === 'no_eligible_route'));
      assert.equal((await delivery.query("SELECT * FROM notice_operations WHERE revision=2 AND channel='whatsapp'")).rowCount, 0);
    });
    await t.test('rate-limit deferral preserves the retry budget and five ordinary attempts exhaust it', async () => {
      const candidateId = 'retry-1';
      await tx(delivery, c => acceptNoticePage(c, {revision: 3, publishAt: later(3600), releasedAt: later(3600),
        expectedCount: 1, identityDigest: identityDigest([candidateId]), candidates: [candidateId]}, randomUUID()));
      await delivery.query("INSERT INTO notice_contacts VALUES($1,'sms',true,true)", [candidateId]);
      assert.equal(await tx(delivery, planNotice), true);
      const limited = await tx(delivery, claimNotice);
      assert.ok(limited);
      assert.equal(await tx(delivery, c => finishNotice(c, limited, {kind: 'limited', retryAt: later(3605)}, 60)), true);
      const operation = async () => (await delivery.query(`SELECT state,tries,lease_token,available_at FROM notice_operations
        WHERE provider_key=$1`, [limited.provider_key])).rows[0];
      assert.deepEqual(await operation(), {state: 'queued', tries: 0, lease_token: null, available_at: new Date(later(3605))});
      assert.equal(await tx(delivery, claimNotice), undefined);
      let available = 3605;
      for (let tries = 1; tries <= 5; tries++) {
        await delivery.query('UPDATE business_clock SET frozen_at=$1', [later(available)]);
        const claim = await tx(delivery, claimNotice);
        assert.ok(claim);
        assert.equal(claim.provider_key, limited.provider_key);
        assert.notEqual(claim.lease_token, limited.lease_token);
        assert.notEqual(claim.attemptId, limited.attemptId);
        assert.equal(await tx(delivery, c => finishNotice(c, claim, {kind: 'unknown'}, 60)), true);
        available += tries === 5 ? 0 : 2 ** tries;
        assert.deepEqual(await operation(), {state: tries === 5 ? 'failed' : 'queued', tries, lease_token: null,
          available_at: new Date(later(available))});
        assert.equal(await tx(delivery, claimNotice), undefined);
      }
    });
  } finally {
    for (const p of pools) await p.end();
    // Drop only randomly named schemas created by this test in its opted-in DB.
    for (const name of schemas.reverse()) await root.query(`DROP SCHEMA ${name} CASCADE`);
    await root.end();
  }
});
