import assert from 'node:assert/strict';
import { IncomingMessage } from 'node:http';
import { Socket } from 'node:net';
import test from 'node:test';
import viteConfig from '../vite.config.ts';
import { acceptedRecipients, api, parseManifest, readUploadStatus, sha256File, StaffApiError } from '../web/src/staff-api.ts';

const sheet = {
  sheetId: 'exam-2026-demo-1-shift-1',
  candidateId: 'demo-1',
  shift: 'shift-1',
  sha256: '0c1dc7f17be5daf6fb1efcb5e68dde6ddf1910251a057ccdbf97387229629f8c',
};

test('draft manifest validates board identity, digest, and duplicates', () => {
  assert.deepEqual(parseManifest(JSON.stringify([sheet])), [sheet]);
  assert.throws(() => parseManifest('{broken'), /valid JSON/);
  assert.throws(() => parseManifest('[]'), /at least one sheet/);
  assert.throws(() => parseManifest(JSON.stringify([{ ...sheet, sheetId: 'unrelated' }])), /board sheet identity/);
  assert.throws(() => parseManifest(JSON.stringify([{ ...sheet, sha256: 'bad' }])), /SHA-256/);
  assert.throws(() => parseManifest(JSON.stringify([sheet, sheet])), /Duplicate sheet identity/);
});

test('receipts supply the missing manifest independently of a draft', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ missing: [sheet], received: 2 }));
  const signal = new AbortController().signal;
  assert.deepEqual(await readUploadStatus(' board session ', 'hub', signal), {
    sessionId: ' board session ', received: 2, missing: [sheet],
  });
  const [path, options] = fetch.mock.calls[0].arguments as unknown as [string, RequestInit];
  assert.equal(path, '/assessment/uploads/%20board%20session%20');
  assert.equal(new Headers(options.headers).get('Authorization'), 'Bearer hub');
  assert.equal(options.signal, signal);
  fetch.mock.mockImplementation(async () => Response.json({ received: 2 }));
  await assert.rejects(readUploadStatus('board session', 'hub', signal), /Missing sheets/);
});

test('binary SHA-256 uses all bytes and enforces the upload limit', async () => {
  const file = new File([Uint8Array.of(0, 255, 128, 10, 13, 0)], 'scan.pgm');
  assert.equal(await sha256File(file), sheet.sha256);
  await assert.rejects(sha256File(new File([], 'empty.pgm')), /2 MiB/);
  await assert.rejects(sha256File(new File([new Uint8Array(2 * 1024 * 1024 + 1)], 'large.pgm')), /2 MiB/);
});

test('API preserves HTTP status and owner errors for plain-text 401 and JSON 404', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('Unauthorized', { status: 401 }));
  await assert.rejects(api('/assessment/uploads/session', 'expired'), { name: 'Error', message: '401 Unauthorized', status: 401 });
  fetch.mock.mockImplementation(async () => Response.json({ error: 'Error: No released notice audience' }, { status: 404 }));
  await assert.rejects(api('/delivery/admin/notices/1', 'admin'), error =>
    error instanceof StaffApiError && error.status === 404 && /No released notice audience/.test(error.message));
});

test('delivery acceptance counts each recipient once by the report cutoff', () => {
  const report = {
    cutoff: '2026-12-06T12:00:00Z',
    confirmed: 1,
    candidates: [
      { status: 'confirmed', operations: [{ acceptedAt: '2026-12-06T11:58:00Z' }, { acceptedAt: '2026-12-06T11:59:00Z' }] },
      { status: 'accepted_unconfirmed', operations: [{ acceptedAt: '2026-12-06T12:00:00Z' }] },
      { status: 'queued', operations: [{ acceptedAt: '2026-12-06T12:01:00Z' }, { acceptedAt: null }] },
    ],
  };
  assert.equal(acceptedRecipients(report), 2);
  assert.equal(acceptedRecipients({ ...report, candidates: [] }), 0);
  assert.equal(acceptedRecipients({ ...report, candidates: [{ status: 'queued' }] }), undefined);
});

test('Vite forwards only exact fixed-owner method/path pairs and keeps the query', () => {
  const proxies = Object.entries(viteConfig.server?.proxy ?? {});
  function request(method: string, url: string) {
    const entry = proxies.find(([pattern]) => new RegExp(pattern).test(url));
    assert.ok(entry, `Expected an owner proxy for ${url}`);
    const [, options] = entry;
    assert.ok(typeof options !== 'string' && options.bypass && options.rewrite);
    const incoming = new IncomingMessage(new Socket());
    incoming.method = method;
    incoming.url = url;
    incoming.headers.authorization = 'Bearer test';
    const blocked = options.bypass(incoming, undefined, options) === false;
    assert.equal(incoming.headers.authorization, 'Bearer test');
    return blocked ? false : [options.target, options.rewrite(url)];
  }
  const allowed = [
    ['GET', '/admissions/me'], ['POST', '/admissions/payments'],
    ['GET', '/credentials/card?format=pdf'], ['POST', '/credentials/photo'], ['GET', '/credentials/qr/example'],
    ['GET', '/assessment/publications'], ['GET', '/assessment/workflows/workflow-id'],
    ['POST', '/assessment/uploads'], ['GET', '/assessment/uploads/%20board%20session%20'],
    ['PUT', '/assessment/uploads/%20board%20session%20/exam-2026-demo-1-shift-1'],
    ['GET', '/serving/result'], ['GET', '/serving/result/revisions'],
    ['GET', '/delivery/admin/notices/2?cutoff=2026-12-06T12%3A00%3A00Z'],
  ];
  for (const owner of ['admissions', 'credentials', 'assessment', 'serving']) {
    allowed.push(['GET', `/${owner}/admin/state`], ['GET', `/${owner}/admin/jobs`]);
  }
  const targets: Record<string, string> = { admissions: '3001', credentials: '3002', assessment: '3003', serving: '3004', delivery: '3005' };
  for (const [method, path] of allowed) {
    const owner = path.split('/')[1];
    assert.deepEqual(request(method, path), [`http://${owner}:${targets[owner]}`, path.slice(owner.length + 1)]);
  }
  for (const [method, path] of [
    ['GET', '/admissions/payments'], ['POST', '/admissions/payments/callback'], ['POST', '/credentials/admin/faults'],
    ['POST', '/assessment/publications'], ['POST', '/assessment/workflows/id/resume'], ['PUT', '/assessment/uploads/id'],
    ['GET', '/assessment/uploads/id/sheet'], ['POST', '/serving/admin/clock'], ['POST', '/delivery/notices/receipt'],
    ['GET', '/assessment/uploads/%2e%2e'], ['GET', '/delivery/admin/notices/0'], ['GET', '/delivery/admin/notices/2/extra'], ['GET', '/serving/result/'],
  ]) assert.equal(request(method, path), false, `${method} ${path}`);
});
