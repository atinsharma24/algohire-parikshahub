import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {providerKey, localSimulatorUrl} from '../src/notice-contract.js';
import {serving, request, until, pause} from './client.js';

localSimulatorUrl(serving);
const delivery = localSimulatorUrl(process.env.DELIVERY_URL || 'http://localhost:3006');
const simulator = localSimulatorUrl(process.env.NOTICE_SIMULATOR_URL || 'http://localhost:3011');
const start = performance.now();
const state = await request(serving, '/admin/state');
assert.equal(state.revisions.length, 1, 'Use a fresh scenario-12-prepared namespace with exactly revision 1 staged');
const revision = state.revisions[0];
assert.equal(revision.revision, 1);
assert.equal(revision.count, 12, 'This live fixture exercises the twelve demo identities');
const publishAt = Date.parse(revision.publish_at);
assert.ok(Date.parse(state.clock) < publishAt, 'Scenario 13 needs a staged result before release');
const at = (seconds: number) => new Date(publishAt + seconds * 1000).toISOString();
const ids = Array.from({length: 12}, (_, i) => `demo-${i + 1}`);
const oracle = await request(simulator, '/admin/notices');
assert.equal(oracle.operations.length, 0, 'Use a fresh simulator');
const ledger = await request(delivery, '/admin/notice-ledger');
assert.equal(ledger.operations.length, 0, 'Use a fresh delivery owner');
const fixtures = [
  {n: 1, outcome: 'dropped', delayMs: 0, firstAck: 'normal'},
  {n: 2, outcome: 'delivered', delayMs: 120000, firstAck: 'normal'},
  {n: 3, outcome: 'delivered', delayMs: 59000, firstAck: 'normal'},
  {n: 4, outcome: 'delivered', delayMs: 1000, firstAck: 'normal'},
  {n: 5, outcome: 'delivered', delayMs: 0, firstAck: 'slow'},
  {n: 6, outcome: 'delivered', delayMs: 0, firstAck: 'lost'}
].map(({n, ...f}) => ({key: providerKey(1, `demo-${n}`, 'sms'), ...f}));
await request(simulator, '/admin/notice-fixtures', 'local-admin', {fixtures, smsPerSecond: 100, whatsappPerSecond: 500});
await request(delivery, '/admin/notice-contacts', 'local-admin', {
  contacts: ids.flatMap(candidateId => ['sms','whatsapp'].map(channel => ({candidateId, channel, eligible: true, consent: true})))
});
await request(delivery, '/admin/notice-cut', 'local-admin', {key: providerKey(1, 'demo-4', 'sms')});
async function clock(seconds: number) {
  const time = at(seconds);
  await request(simulator, '/admin/notice-clock', 'local-admin', {at: time});
  await request(delivery, '/admin/clock', 'local-admin', {at: time});
  await request(serving, '/admin/clock', 'local-admin', {at: time});
}
await clock(-0.001);
await pause(500);
assert.equal((await request(simulator, '/admin/notices')).operations.length, 0, 'Early provider submission');
for (let n = 1; n <= 12; n++) {
  const response = await fetch(serving + '/result', {headers: {authorization: `Bearer demo-token-${n}`}});
  assert.equal(response.status, 202);
}
await clock(0);
await until(() => request(simulator, '/admin/notices'), s => s.operations.length === 12, 'SMS audience');
// The worker must be supervised/restarted locally. Leases expire in real time.
const recovered = await until(() => request(delivery, '/admin/notice-ledger'), s => {
  const key = providerKey(1, 'demo-4', 'sms');
  return s.cuts.some((c: any) => c.provider_key === key && c.hit_at)
    && s.attempts.filter((a: any) => a.provider_key === key).length >= 2
    && s.operations.every((o: any) => ['accepted','confirmed'].includes(o.state));
}, 'real worker acceptance crash and lease reclaim');
assert.equal(new Set(recovered.operations.map((o: any) => o.provider_key)).size, 12);
await clock(1);
await until(() => request(delivery, '/admin/notices/1'), s => s.confirmed === 9, 'ordinary and crash-recovered SMS receipts');
await clock(59);
await until(() => request(delivery, '/admin/notices/1'), s => s.confirmed === 10, 'delayed SMS before fallback cutoff');
await clock(60);
await until(() => request(simulator, '/admin/notices'), s => s.operations.filter((o: any) => o.channel === 'whatsapp').length === 2, 'two receipt-timeout fallbacks');
const cutoff = await request(delivery, '/admin/notices/1?cutoff=' + encodeURIComponent(at(60)));
assert.equal(cutoff.audienceComplete, true);
assert.equal(cutoff.confirmed, 10);
assert.deepEqual(cutoff.unreached.map((r: any) => r.candidateId).sort(), ['demo-1','demo-2']);
await clock(120);
const final = await until(() => request(delivery, '/admin/notices/1'), s => s.confirmed === 12, 'final positive reach evidence');
assert.equal(final.unreached.length, 0);
const truth = await request(simulator, '/admin/notices');
const delivered = truth.operations.filter((o: any) => o.outcome === 'delivered');
assert.equal(truth.operations.filter((o: any) => o.channel === 'sms').length, 12);
assert.equal(truth.operations.filter((o: any) => o.channel === 'whatsapp').length, 2);
assert.equal(delivered.length, 13);
assert.equal(new Set(delivered.map((o: any) => o.candidate_id)).size, 12);
assert.equal(new Set(truth.operations.map((o: any) => `${o.revision}:${o.candidate_id}:${o.channel}`)).size, truth.operations.length);
assert.equal((await request(delivery, '/admin/notices/1?cutoff=' + encodeURIComponent(at(60)))).confirmed, 10);
const unauthorized = await fetch(delivery + '/notices/receipt', {method: 'POST', headers: {'content-type': 'application/json'}, body: '{}'});
assert.equal(unauthorized.status, 401);
for (let n = 1; n <= 12; n++) {
  const result = await request(serving, '/result', `demo-token-${n}`);
  assert.equal(result.candidateId, `demo-${n}`);
  assert.equal(result.revision, 1);
}
const proof = {scenario: 13, fixture: 'notice12-v1', executedPass: true, candidates: 12,
  smsAccepted: 12, seededSilentDrops: 1, whatsappAccepted: 2, providerDeliveries: 13,
  sameChannelDuplicates: 0, crossChannelOverlap: ['demo-2'], confirmedAtCutoff: cutoff.confirmed,
  finalConfirmed: final.confirmed, unreached: final.unreached, realLeaseReclaim: true,
  wallElapsedMs: Math.round(performance.now() - start), businessElapsedSeconds: 120,
  scope: 'Scaled twelve-candidate live proof; one seeded drop; capacity and exact 2% are separate tests'};
await new Promise<void>((resolve, reject) => {
  process.stdout.write(`${JSON.stringify(proof)}\n`, error => error ? reject(error) : resolve());
});
