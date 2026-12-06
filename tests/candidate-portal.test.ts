import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import CandidatePortal, {
  ApiRequestError,
  DEMO_TOKENS,
  MAX_PHOTO_BYTES,
  checkPublicQr,
  computeFileFingerprint,
  downloadCardPdf,
  fetchCandidateIdentity,
  fetchCandidateResult,
  fetchCandidateRevisions,
  fetchCardStatus,
  generateUuid,
  inspectPngBytes,
  resolvePhotoIdempotencyKey,
  submitExamPayment,
  uploadCandidatePhoto,
  type PendingPhotoUpload,
} from '../web/src/CandidatePortal.tsx';
import { networkErrorMessage } from '../web/src/network-error.ts';

function makePngHeader(width: number, height: number, interlace = 0, totalBytes = 64): Uint8Array {
  const bytes = new Uint8Array(Math.max(33, totalBytes));
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13, false);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12); // IHDR
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  bytes[28] = interlace;
  return bytes;
}

test('CandidatePortal renders demo-token-1..12 selector and candidate-only sections without invented payment state', () => {
  const html = renderToStaticMarkup(createElement(CandidatePortal, { pendingPhotos: new Map() }));
  assert.equal(DEMO_TOKENS.length, 12);
  for (const token of DEMO_TOKENS) {
    assert.ok(html.includes(`value="${token}"`), `Missing ${token} option`);
  }
  assert.ok(html.includes('Candidate Portal'));
  assert.ok(html.includes('Pay / Retry Exam Fee'));
  assert.ok(html.includes('No payment submission has been sent in this session'));
  assert.ok(html.includes('Download Admit Card PDF'));
  assert.ok(html.includes('Upload Photo &amp; Reissue Card'));
  assert.ok(html.includes('Public QR Validity Check'));
  assert.ok(!html.includes('StaffHub'));
  assert.ok(!html.includes('local-admin'));
});

test('a resumed candidate session exposes the pending key and keeps the PDF and photo picker disabled', () => {
  const bytes = makePngHeader(256, 256);
  const pendingPhotos = new Map<string, PendingPhotoUpload>([[DEMO_TOKENS[0], {
    key: 'retained-photo-key',
    photo: {
      name: 'pending.png', contentType: 'image/png', bytes, fingerprint: 'fingerprint',
      inspection: inspectPngBytes(bytes), selection: 1,
    },
  }]]);
  const html = renderToStaticMarkup(createElement(CandidatePortal, { pendingPhotos }));
  assert.match(html, /Photo upload outcome is unknown/);
  assert.match(html, /<code>retained-photo-key<\/code>/);
  assert.match(html, /<button[^>]*>Retry Upload \(Same Key\)<\/button>/);
  assert.match(html, /<button[^>]*disabled=""[^>]*>Download Admit Card PDF<\/button>/);
  assert.match(html, /<input(?=[^>]*id="candidate-photo-input")(?=[^>]*disabled="")[^>]*>/);
});

test('fetchCandidateIdentity sends bearer token and handles 200 and 401', async () => {
  const calls: Array<{ url: string; auth: string | null }> = [];
  const okFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    calls.push({ url: String(input), auth: headers.get('authorization') });
    return new Response(JSON.stringify({ id: 'demo-4' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;

  const identity = await fetchCandidateIdentity('demo-token-4', undefined, okFetch);
  assert.deepEqual(identity, { id: 'demo-4' });
  assert.deepEqual(calls, [{ url: '/admissions/me', auth: 'Bearer demo-token-4' }]);

  const failFetch = (async () =>
    new Response(JSON.stringify({ error: 'HttpError: Invalid demo token' }), {
      status: 401,
      headers: { 'content-type': 'application/json' },
    })) as typeof fetch;

  await assert.rejects(
    () => fetchCandidateIdentity('bad-token', undefined, failFetch),
    (err: unknown) => err instanceof ApiRequestError && err.status === 401
  );
});

test('network errors show retry guidance without replacing HTTP or other errors', () => {
  for (const detail of ['Failed to fetch', 'Load failed', 'NetworkError when attempting to fetch resource.']) {
    assert.equal(networkErrorMessage(new TypeError(detail)), 'Could not reach the server. Check your connection and try again.');
  }
  assert.equal(networkErrorMessage(new ApiRequestError(503, 'Failed to fetch')), undefined);
  assert.equal(networkErrorMessage(new DOMException('Aborted', 'AbortError')), undefined);
  assert.equal(networkErrorMessage(new TypeError('Unexpected payload')), undefined);
});

test('submitExamPayment posts {} deliberately and handles pending, paid, review, and waived', async () => {
  for (const state of ['pending', 'paid', 'review', 'waived'] as const) {
    let seenMethod: string | undefined;
    let seenBody: unknown;
    const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      assert.equal(String(input), '/admissions/payments');
      seenMethod = init?.method;
      seenBody = init?.body;
      return new Response(
        JSON.stringify(state === 'waived' ? { state } : { state, provider_key: 'exam-fee:demo-1' }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }) as typeof fetch;

    const result = await submitExamPayment('demo-token-1', undefined, mockFetch);
    assert.equal(seenMethod, 'POST');
    assert.equal(seenBody, '{}');
    assert.equal(result.state, state);
  }
});

test('fetchCardStatus and downloadCardPdf handle 200 PDF, 202 JSON, and 409 conflict', async () => {
  const readyFetch = (async () =>
    new Response(JSON.stringify({ id: 'card-uuid-1', version: 2, state: 'ready' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })) as typeof fetch;
  assert.deepEqual(await fetchCardStatus('demo-token-1', undefined, readyFetch), {
    kind: 'ready',
    id: 'card-uuid-1',
    version: 2,
  });

  const reissuingFetch = (async () =>
    new Response(JSON.stringify({ state: 'reissuing', version: 3 }), {
      status: 202,
      headers: { 'content-type': 'application/json' },
    })) as typeof fetch;
  assert.deepEqual(await fetchCardStatus('demo-token-1', undefined, reissuingFetch), {
    kind: 'reissuing',
    version: 3,
  });

  const pdfFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    assert.equal(String(input), '/credentials/card?download=true');
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer demo-token-1');
    return new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46]), {
      status: 200,
      headers: { 'content-type': 'application/pdf' },
    });
  }) as typeof fetch;
  const pdfOutcome = await downloadCardPdf('demo-token-1', undefined, pdfFetch);
  assert.equal(pdfOutcome.outcome, 'pdf');

  const pendingDownloadFetch = (async () =>
    new Response(JSON.stringify({ state: 'queued' }), {
      status: 202,
      headers: { 'content-type': 'application/json' },
    })) as typeof fetch;
  const pendingOutcome = await downloadCardPdf('demo-token-1', undefined, pendingDownloadFetch);
  assert.deepEqual(pendingOutcome, { outcome: 'pending', status: { kind: 'queued' } });

  const conflictDownloadFetch = (async () =>
    new Response(JSON.stringify({ error: 'Card changed during download; retry' }), {
      status: 409,
      headers: { 'content-type': 'application/json' },
    })) as typeof fetch;
  const conflictOutcome = await downloadCardPdf('demo-token-1', undefined, conflictDownloadFetch);
  assert.equal(conflictOutcome.outcome, 'conflict');
});

test('photo inspection, idempotency key retention, and definitive or retryable upload responses', async () => {
  const validPng = makePngHeader(256, 256, 0, 1024);
  assert.equal(inspectPngBytes(validPng).warnings.length, 0);

  const oversizedPng = makePngHeader(513, 256, 0, MAX_PHOTO_BYTES + 1);
  assert.ok(inspectPngBytes(oversizedPng).warnings.length >= 2);

  const fpA = await computeFileFingerprint(validPng);
  const fpB = await computeFileFingerprint(makePngHeader(128, 128, 0, 1024));
  const key1 = resolvePhotoIdempotencyKey(null, null, fpA, () => 'uuid-1');
  assert.equal(key1, 'uuid-1');
  assert.equal(resolvePhotoIdempotencyKey(fpA, key1, fpA, () => 'uuid-2'), 'uuid-1');
  assert.equal(resolvePhotoIdempotencyKey(fpA, key1, fpB, () => 'uuid-2'), 'uuid-2');

  const okUpload = (async (input: RequestInfo | URL, init?: RequestInit) => {
    assert.equal(String(input), '/credentials/photo');
    const headers = new Headers(init?.headers);
    assert.equal(headers.get('content-type'), 'image/png');
    assert.equal(headers.get('idempotency-key'), key1);
    return new Response(JSON.stringify({ cardId: 'new-card-id', version: 2 }), {
      status: 202,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
  const accepted = await uploadCandidatePhoto('demo-token-1', validPng, 'image/png', key1, undefined, okUpload);
  assert.deepEqual(accepted, { ok: true, status: 202, receipt: { cardId: 'new-card-id', version: 2 } });

  for (const [status, sameKey] of [
    [401, false], [400, false], [409, false], [413, false], [415, false],
    [408, true], [500, true], [502, true], [503, true], [504, true],
  ] as const) {
    const errFetch = (async () =>
      new Response(JSON.stringify({ error: `Server ${status}` }), {
        status,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;
    const outcome = await uploadCandidatePhoto('demo-token-1', validPng, 'image/png', key1, undefined, errFetch);
    assert.equal(outcome.ok, false);
    if (!outcome.ok) {
      assert.equal(outcome.status, status);
      assert.ok(outcome.message.startsWith(`${status} `));
      assert.equal(outcome.retryableWithSameKey, sameKey, `HTTP ${status}`);
    }
  }
});

test('photo POST surfaces lost responses and unusable acceptance receipts as errors', async () => {
  const bytes = makePngHeader(256, 256, 0, 1024);
  const submit = (mockFetch: typeof fetch) => uploadCandidatePhoto('demo-token-1', bytes, 'image/png', 'key', undefined, mockFetch);
  const interrupted = new TypeError('Connection lost');
  await assert.rejects(submit(async () => { throw interrupted; }), interrupted);
  await assert.rejects(submit(async () => new Response('{', { status: 202 })), SyntaxError);
  await assert.rejects(submit(async () => Response.json({ cardId: '', version: 0 }, { status: 202 })), /Invalid reissue receipt/);
});

test('serving results and revisions never send query strings and handle unpublished 202', async () => {
  const seenUrls: string[] = [];
  const unpublishedFetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    seenUrls.push(url);
    assert.equal(url.includes('?'), false);
    if (url === '/serving/result') {
      return new Response(JSON.stringify({ candidateId: 'demo-2', status: 'unpublished' }), {
        status: 202,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ candidateId: 'demo-2', revisions: [] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;

  const res = await fetchCandidateResult('demo-token-2', undefined, unpublishedFetch);
  const rev = await fetchCandidateRevisions('demo-token-2', undefined, unpublishedFetch);
  assert.deepEqual(res, { status: 'unpublished', candidateId: 'demo-2' });
  assert.deepEqual(rev, { candidateId: 'demo-2', revisions: [] });
  assert.deepEqual(seenUrls, ['/serving/result', '/serving/result/revisions']);
});

test('checkPublicQr calls /credentials/qr/{id} without Authorization header', async () => {
  const qrFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    assert.equal(String(input), '/credentials/qr/550e8400-e29b-41d4-a716-446655440000');
    const headers = new Headers(init?.headers);
    assert.equal(headers.get('authorization'), null);
    return new Response(JSON.stringify({ valid: true }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;

  assert.deepEqual(await checkPublicQr('550e8400-e29b-41d4-a716-446655440000', undefined, qrFetch), {
    valid: true,
  });
});

test('photo fingerprint hashes the selected bytes with SHA-256 and generates a UUID v4', async () => {
  const input = new TextEncoder().encode('xabcx').subarray(1, 4);
  assert.equal(
    await computeFileFingerprint(input),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
  );
  assert.match(generateUuid(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
});

test('photo preparation requires Web Crypto and explains how to recover when it is unavailable', async (t) => {
  t.mock.getter(globalThis, 'crypto', () => undefined);
  const instructions = /HTTPS or http:\/\/localhost/;
  await assert.rejects(computeFileFingerprint(new Uint8Array([1, 2, 3])), instructions);
  assert.throws(generateUuid, instructions);
});

test('card reconciliation sends an uncached status request and forwards cancellation', async () => {
  const { signal } = new AbortController();
  const status = await fetchCardStatus('demo-token-1', signal, async (_input, init) => {
    assert.equal(init?.signal, signal);
    assert.equal(init?.cache, 'no-store');
    return Response.json({ state: 'replacement-queued', id: 'current-card', version: 2 });
  });
  assert.deepEqual(status, { kind: 'replacement-queued', id: 'current-card', version: 2 });
});
