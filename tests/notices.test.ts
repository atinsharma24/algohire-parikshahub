import test from 'node:test';
import assert from 'node:assert/strict';
import type {PoolClient} from 'pg';
import {defaultOutcome, localSimulatorUrl, noticePage, noticeSubmission, providerKey} from '../src/notice-contract.js';
import {claimNotice, dispatchNoticeBatch, type NoticeClaim} from '../src/notices.js';

test('provider operation keys are stable, channel/revision scoped and contain no candidate reference', () => {
  const key = providerKey(1, 'fixture-50', 'sms');
  assert.equal(key, providerKey(1, 'fixture-50', 'sms'));
  assert.notEqual(key, providerKey(2, 'fixture-50', 'sms'));
  assert.notEqual(key, providerKey(1, 'fixture-50', 'whatsapp'));
  assert.equal(key.includes('fixture'), false);
  assert.equal(noticeSubmission.safeParse({key, revision: 1, candidateId: '+919999999999', channel: 'sms', template: 'result-available-v1'}).success, false);
});
test('seeded cohorts have exact 2 percent SMS silent drops and reliable alternate delivery', () => {
  const ids = Array.from({length: 9000}, (_, i) => `fixture-${i + 1}`);
  assert.equal(ids.filter(id => defaultOutcome(id, 'sms') === 'dropped').length, 180);
  assert.equal(ids.slice(0, 1800).filter(id => defaultOutcome(id, 'sms') === 'dropped').length, 36);
  assert.ok(ids.every(id => defaultOutcome(id, 'whatsapp') === 'delivered'));
});
test('release contracts reject premature releases, duplicate identities and unexpected personal data', () => {
  const page = {revision: 1, publishAt: '2026-12-07T10:00:00.000Z', releasedAt: '2026-12-07T10:00:00.000Z',
    expectedCount: 1, identityDigest: 'a'.repeat(64), candidates: ['fixture-1']};
  assert.ok(noticePage.safeParse(page).success);
  assert.equal(noticePage.safeParse({...page, releasedAt: '2026-12-07T09:59:59.999Z'}).success, false);
  assert.equal(noticePage.safeParse({...page, candidates: ['fixture-1','fixture-1']}).success, false);
  assert.equal(noticePage.safeParse({...page, phone: 'private'}).success, false);
});
test('release pages accept a 900000-recipient cohort up to the supported ceiling', () => {
  const at = '2026-12-07T10:00:00.000Z';
  const page = {revision: 1, publishAt: at, releasedAt: at, expectedCount: 900_000,
    identityDigest: 'a'.repeat(64), candidates: ['fixture-1']};
  assert.equal(noticePage.parse(page).expectedCount, 900_000);
  assert.equal(noticePage.parse({...page, expectedCount: 1_000_000}).expectedCount, 1_000_000);
  assert.equal(noticePage.safeParse({...page, expectedCount: 1_000_001}).success, false);
});
test('a throttle change between the intent and operation reads leaves the claim untouched', async () => {
  const client = {async query(sql: string) {
    if (sql.includes('FROM business_clock')) return {rows: [{at: new Date()}]};
    if (sql.startsWith('SELECT i.*')) return {rows: [{revision: 1, candidate_id: 'fixture-1'}]};
    if (sql.startsWith('SELECT o.*')) return {rows: []};
    assert.fail(`Unexpected query after the operation disappeared: ${sql}`);
  }} as unknown as PoolClient;
  assert.equal(await claimNotice(client), undefined);
});
test('an empty or failed claim does not discard earlier committed claims', async t => {
  const claim: NoticeClaim = {revision: 1, candidate_id: 'fixture-1', channel: 'sms', provider_key: 'key',
    lease_token: 'lease', attemptId: 'attempt', trace_id: 'trace'};
  const next = [claim, undefined, {...claim, candidate_id: 'fixture-2', provider_key: 'key-2'}];
  const sent: NoticeClaim[] = [];
  const log = t.mock.method(console, 'error', () => {});
  const count = await dispatchNoticeBatch(60, async () => {
    if (!next.length) throw new Error('claim transaction failed');
    return next.shift();
  }, async (value, seconds) => {
    assert.equal(seconds, 60);
    sent.push(value);
  });
  assert.equal(count, 2);
  assert.deepEqual(sent.map(value => value.provider_key), ['key', 'key-2']);
  assert.equal(log.mock.callCount(), 1);
});
test('notification transport permits only the local simulator services', () => {
  assert.equal(localSimulatorUrl('http://127.0.0.1:3011'), 'http://127.0.0.1:3011');
  assert.equal(localSimulatorUrl('http://notice-simulator:3011'), 'http://notice-simulator:3011');
  for (const url of ['https://sms.example.com', 'http://example.com', 'http://localhost@external.com', 'http://localhost/path']) {
    assert.throws(() => localSimulatorUrl(url));
  }
});

test('unreached report preserves uncertainty and late evidence at a past cutoff', async () => {
  const {noticeReport} = await import('../src/notices.js');
  const {identityDigest} = await import('../src/result-contract.js');
  const at = (seconds: number) => new Date(Date.UTC(2027, 0, 1, 10, 0, seconds));
  const ids = ['confirmed-1','late-2','missing-3','failed-4','queued-5','unknown-6'];
  const op = (changes = {}) => ({channel: 'sms', state: 'accepted', createdAt: at(0).toISOString(),
    acceptedAt: null, closedAt: null, ...changes});
  const base = {planned_at: at(0), confirmed_at: null, delivered_at: null, attempted_at: null, operations: [], route_reason: null};
  const rows = [
    {...base, candidate_id: ids[0], confirmed_at: at(10), delivered_at: at(0), operations: [op({acceptedAt: at(0)})]},
    {...base, candidate_id: ids[1], confirmed_at: at(120), delivered_at: at(0), operations: [op({acceptedAt: at(0), state: 'confirmed'})]},
    {...base, candidate_id: ids[2], route_reason: 'no eligible consented channel'},
    {...base, candidate_id: ids[3], operations: [op({state: 'failed', closedAt: at(5)})]},
    {...base, candidate_id: ids[4], planned_at: null},
    {...base, candidate_id: ids[5], attempted_at: at(1), operations: [op({state: 'sending'})]}
  ];
  // This checks report arithmetic over invented rows. PostgreSQL execution is covered
  // by the separately opted-in integration suite.
  const client = {async query(sql: string) {
    if (sql.startsWith('SELECT * FROM notice_releases')) return {rows: [{publish_at: at(0), expected_count: 6, identity_digest: identityDigest(ids)}]};
    if (sql.includes('FROM business_clock')) return {rows: [{at: at(180)}]};
    return {rows};
  }} as unknown as import('pg').PoolClient;
  const report = await noticeReport(client, 1, at(60).toISOString());
  assert.equal(report.audienceComplete, true);
  assert.equal(report.confirmed, 1);
  assert.equal(report.unreached.length, 5);
  assert.deepEqual(report.candidates.map(r => r.status), [
    'confirmed','accepted_unconfirmed','no_eligible_route','failed_or_cancelled','queued','attempted_unconfirmed'
  ]);
  assert.equal(report.candidates[1].lateConfirmation, true);
  assert.equal(report.candidates[1].deliveredAt?.getTime(), at(0).getTime());
});

test('report exposes missing released intents independently of confirmed received rows', async () => {
  const {noticeReport} = await import('../src/notices.js');
  const {identityDigest} = await import('../src/result-contract.js');
  const at = new Date('2027-01-01T10:00:00.000Z');
  const client = {async query(sql: string) {
    if (sql.startsWith('SELECT * FROM notice_releases')) return {rows: [{publish_at: at, expected_count: 2, identity_digest: identityDigest(['fixture-1','fixture-2'])}]};
    if (sql.includes('FROM business_clock')) return {rows: [{at}]};
    return {rows: [{candidate_id: 'fixture-1', operations: [], confirmed_at: at}]};
  }} as unknown as import('pg').PoolClient;
  const report = await noticeReport(client, 1);
  assert.equal(report.confirmed, 1);
  assert.equal(report.audienceComplete, false);
  assert.equal(report.missingIntents, 1);
});
