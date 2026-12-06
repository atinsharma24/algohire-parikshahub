import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {cpus} from 'node:os';
import {decodePDFRawStream, PDFArray, PDFDocument, PDFRawStream} from 'pdf-lib';

type Card = {id: string; version: number};
type Fingerprint = {length: number; digest: string};
type Mode = 'status' | 'download';

const candidates = Array.from({length: 12}, (_, i) => `demo-${i + 1}`);

export function fingerprint(bytes: Buffer): Fingerprint {
  return {length: bytes.length, digest: createHash('sha256').update(bytes).digest('hex')};
}

export function pdfFailure(headers: Headers, bytes: Buffer, expected?: Fingerprint) {
  if (headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/pdf') return 'non-pdf-mime';
  if (bytes.subarray(0, 5).toString('latin1') !== '%PDF-') return 'non-pdf-magic';
  if (expected) {
    const actual = fingerprint(bytes);
    if (actual.length !== expected.length || actual.digest !== expected.digest) return 'wrong-pdf-body';
  }
}

export function statusFailure(bytes: Buffer, card: Card) {
  try {
    const body = JSON.parse(bytes.toString('utf8'));
    if (body?.id !== card.id || body.version !== card.version || body.state !== 'ready') return 'wrong-status-body';
  } catch {
    return 'invalid-status-json';
  }
}

export async function verifyPdfIdentity(bytes: Buffer, candidate: string, cardId: string) {
  const pdf = await PDFDocument.load(bytes);
  const contents = pdf.getPage(0).node.Contents();
  const streams = contents instanceof PDFArray ? contents.asArray() : [contents];
  const text = streams.map(ref => {
    const stream = pdf.context.lookup(ref);
    assert.ok(stream instanceof PDFRawStream, 'Missing card PDF page stream');
    return Buffer.from(decodePDFRawStream(stream).decode()).toString('latin1');
  }).join('\n');
  // The card renderer writes each line as one Helvetica hex-string Tj operand.
  const lines = Array.from(text.matchAll(/<([\da-f]+)>\s+Tj\b/gi), match => Buffer.from(match[1], 'hex').toString('latin1'));
  assert.ok(lines.includes(`Candidate: ${candidate}`) && lines.includes(`Card: ${cardId}`), 'Wrong candidate or card ID in PDF');
}

function config() {
  assert.ok(process.env.CREDENTIALS_URL, 'CREDENTIALS_URL is required');
  const base = new URL(process.env.CREDENTIALS_URL);
  assert.ok(
    ['http:', 'https:'].includes(base.protocol) && ['credentials', 'localhost', '127.0.0.1', '[::1]'].includes(base.hostname) &&
    base.pathname === '/' && !base.search && !base.hash && !base.username && !base.password,
    'Use a local Credentials origin, such as http://credentials:3002',
  );
  const mode = process.env.MODE ?? 'both';
  assert.ok(mode === 'status' || mode === 'download' || mode === 'both', 'MODE must be status, download, or both');
  const modes: Mode[] = mode === 'both' ? ['status', 'download'] : [mode];
  assert.ok((process.env.CACHE_MODE ?? 'warm') === 'warm', 'Only CACHE_MODE=warm is supported');
  const seconds = Number(process.env.LOAD_SECONDS ?? 10);
  const timeout = Number(process.env.REQUEST_TIMEOUT_MS ?? 5000);
  const concurrencies = (process.env.CONCURRENCY ?? '10,25,50,100').split(',').map(Number);
  assert.ok(Number.isInteger(seconds) && seconds >= 1 && seconds <= 300, 'LOAD_SECONDS must be an integer from 1 to 300');
  assert.ok(Number.isInteger(timeout) && timeout >= 1 && timeout <= 300_000, 'REQUEST_TIMEOUT_MS must be an integer from 1 to 300000');
  assert.ok(concurrencies.every(n => Number.isInteger(n) && n >= 1 && n <= 1000), 'CONCURRENCY must list integers from 1 to 1000');
  return {base, modes, seconds, timeout, concurrencies};
}

function get(url: URL, timeout: number, token?: string) {
  return fetch(url, {
    headers: token ? {authorization: `Bearer ${token}`} : {},
    signal: AbortSignal.timeout(timeout),
    redirect: 'manual',
  });
}

async function preflight(base: URL, status: URL, download: URL, timeout: number) {
  for (const [url, token] of [[status, undefined], [download, undefined], [status, 'invalid'], [status, 'demo-token-13']] as const) {
    const response = await get(url, timeout, token);
    await response.arrayBuffer();
    assert.equal(response.status, 401, `Auth preflight ${url.pathname}${url.search} (${token ?? 'anonymous'})`);
  }

  const rosterResponse = await get(new URL('/admin/state', base), timeout, process.env.ADMIN_TOKEN ?? 'local-admin');
  assert.equal(rosterResponse.status, 200, 'Credentials roster preflight');
  const rows = await rosterResponse.json() as Array<Card & {candidate_id: string; state: string}>;
  assert.ok(Array.isArray(rows) && rows.length === candidates.length, 'Expected 12 roster rows from Credentials');

  const cardIds = new Set<string>();
  const digests = new Set<string>();
  const oracle = [];
  for (const [i, candidate] of candidates.entries()) {
    const token = `demo-token-${i + 1}`;
    try {
      const card = rows.find(row => row.candidate_id === candidate);
      assert.ok(card?.state === 'ready' && typeof card.id === 'string' && card.id.length && Number.isInteger(card.version) && card.version > 0,
        'Expected a ready card in the Credentials roster');
      assert.ok(!cardIds.has(card.id), 'Duplicate card ID');
      cardIds.add(card.id);

      const response = await get(status, timeout, token);
      assert.equal(response.status, 200, `Card status returned HTTP ${response.status}`);
      const invalidStatus = statusFailure(Buffer.from(await response.arrayBuffer()), card);
      assert.ok(!invalidStatus, invalidStatus);

      let expected: Fingerprint | undefined;
      for (let attempt = 0; attempt < 2; attempt++) {
        const pdf = await get(download, timeout, token);
        assert.equal(pdf.status, 200, `Card download returned HTTP ${pdf.status}`);
        assert.ok(pdf.headers.get('cache-control')?.split(',').some(value => value.trim().toLowerCase() === 'no-store'),
          'Expected Cache-Control: no-store on the PDF download');
        const bytes = Buffer.from(await pdf.arrayBuffer());
        const invalidPdf = pdfFailure(pdf.headers, bytes, expected);
        assert.ok(!invalidPdf, invalidPdf);
        if (expected) continue;
        await verifyPdfIdentity(bytes, candidate, card.id);
        expected = fingerprint(bytes);
        assert.ok(!digests.has(expected.digest), 'Duplicate candidate PDF digest');
        digests.add(expected.digest);
      }
      assert.ok(expected);
      oracle.push({token, card, expected});
    } catch (error) {
      throw new Error(`Preflight ${candidate}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return oracle;
}

async function stage(target: URL, mode: Mode, concurrency: number, seconds: number, timeout: number,
  oracle: Awaited<ReturnType<typeof preflight>>) {
  const start = performance.now(), end = start + seconds * 1000;
  const latencies: number[] = [];
  const statuses: Record<string, number> = {}, failures: Record<string, number> = {};
  let requests = 0, errors = 0, totalPdfBytes = 0;

  await Promise.all(Array.from({length: concurrency}, async () => {
    while (performance.now() < end) {
      const {token, card, expected} = oracle[requests++ % oracle.length];
      const started = performance.now();
      let failure: string | undefined;
      try {
        const response = await get(target, timeout, token);
        statuses[response.status] = (statuses[response.status] ?? 0) + 1;
        const bytes = Buffer.from(await response.arrayBuffer());
        if (response.status !== 200) failure = `http-${response.status}`;
        else if (mode === 'status') failure = statusFailure(bytes, card);
        else {
          failure = pdfFailure(response.headers, bytes, expected);
          if (!failure) totalPdfBytes += bytes.length;
        }
      } catch {
        failure = 'timeout-or-network';
      }
      if (failure) {
        errors++;
        failures[failure] = (failures[failure] ?? 0) + 1;
      }
      latencies.push(performance.now() - started);
    }
  }));

  const elapsedMs = performance.now() - start;
  const elapsedSeconds = elapsedMs / 1000;
  const successes = requests - errors;
  latencies.sort((a, b) => a - b);
  const percentile = (p: number) => latencies[Math.ceil(latencies.length * p) - 1] ?? null;
  console.log(JSON.stringify({target: target.href, mode, model: 'closed-loop', concurrency,
    requests, successes, errors, errorRate: requests ? errors / requests : null, statuses, failures,
    elapsedMs, rps: requests / elapsedSeconds, successfulRps: successes / elapsedSeconds,
    totalPdfBytes, throughputMBps: totalPdfBytes / elapsedSeconds / 1_000_000,
    p50Ms: percentile(.5), p95Ms: percentile(.95), p99Ms: percentile(.99), maxMs: latencies.at(-1) ?? null,
    syntheticCandidateCount: oracle.length, cacheMode: 'warm', node: process.version, cpuCount: cpus().length,
    note: 'Warm-up reads precede timing. Cache hits are unmeasured. Results cover 12 synthetic candidates on one shared local host.',
  }));
  if (errors || !requests) process.exitCode = 1;
}

async function main() {
  const {base, modes, seconds, timeout, concurrencies} = config();
  const status = new URL('/card', base), download = new URL('/card?download=true', base);
  const oracle = await preflight(base, status, download, timeout);
  for (const current of modes) {
    for (const concurrency of concurrencies) {
      await stage(current === 'status' ? status : download, current, concurrency, seconds, timeout, oracle);
    }
  }
}

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
