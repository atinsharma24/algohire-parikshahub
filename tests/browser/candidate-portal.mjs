// Run after npm run build: node tests/browser/candidate-portal.mjs
// CHROME_BIN can point to a Chromium executable. All API responses are mocked.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

async function exercisePortal() {
  const check = (condition, message) => {
    if (!condition) throw new Error(message);
  };
  const pause = (ms = 25) => new Promise(resolve => setTimeout(resolve, ms));
  async function waitFor(condition, message) {
    for (let tries = 0; tries < 240; tries += 1) {
      const value = condition();
      if (value) return value;
      await pause();
    }
    throw new Error(message);
  }
  const card = '/credentials/card';
  const photo = '/credentials/photo';
  const download = card + '?download=true';
  const requests = [];
  window.fetch = (path, init) => new Promise((resolve, reject) => {
    const headers = new Headers(init.headers);
    requests.push({ path, signal: init.signal, headers, body: init.body, resolve, reject });
  });
  async function take(path, token = 'demo-token-1') {
    return waitFor(() => {
      const index = requests.findIndex(request =>
        request.path === path && request.headers.get('authorization') === (token === null ? null : 'Bearer ' + token)
      );
      if (index !== -1) return requests.splice(index, 1)[0];
    }, 'Missing request for ' + path + ' and ' + token);
  }
  const reply = (request, data, status = 200) => request.resolve(Response.json(data, { status }));
  const ready = (id, version) => ({ state: 'ready', id, version });
  const text = (selector) => document.querySelector(selector).textContent;
  const button = (selector, name) => [...document.querySelectorAll(selector + ' button')]
    .find(node => node.textContent.trim() === name);
  const key = () => document.querySelector('.cp-file-summary .cp-kv-full code')?.textContent;
  const upload = () => button('#section-photo', 'Upload Photo & Reissue Card');
  const retryUpload = () => button('#section-photo', 'Retry Upload (Same Key)');
  const cardDownload = () => button('#section-card', 'Download Admit Card PDF');
  const refreshCard = () => button('#section-card', 'Refresh Status').click();
  const verifyQr = () => button('#section-qr', 'Verify Card QR').click();
  const qrResult = () => text('#section-qr').includes('Checked ID:');
  let fileInput = await waitFor(() => document.querySelector('#candidate-photo-input'), 'Portal did not mount');
  function choose(name, width) {
    const data = new DataTransfer();
    const bytes = new Uint8Array(33);
    bytes.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
    bytes[19] = width;
    bytes[23] = 1;
    data.items.add(new File([bytes], name, { type: 'image/png' }));
    fileInput.files = data.files;
    fileInput.dispatchEvent(new Event('change', { bubbles: true }));
  }
  const downloadClicks = [];
  HTMLAnchorElement.prototype.click = function () {
    downloadClicks.push({ href: this.href, name: this.download });
  };

  const identity = await take('/admissions/me');
  const result = await take('/serving/result');
  const history = await take('/serving/result/revisions');
  reply(identity, { id: 'demo-1' });
  reply(result, { candidateId: 'demo-1', status: 'unpublished' }, 202);
  reply(history, { candidateId: 'demo-1', revisions: [] });
  reply(await take(card), { state: 'replacement-queued', id: 'poll-card-1', version: 1 });
  const poll = await take(card);
  refreshCard();
  reply(await take(card), ready('active-card-2', 2));
  await waitFor(() => text('#section-card').includes('active-card-2'), 'Manual refresh was not applied');
  check(poll.signal.aborted, 'Manual refresh did not supersede the in-flight poll');
  reply(poll, ready('stale-poll-card', 1));
  await pause();
  check(!text('#section-card').includes('stale-poll-card'), 'Late poll replaced the manual refresh');

  const readFile = File.prototype.arrayBuffer;
  const digest = crypto.subtle.digest.bind(crypto.subtle);
  let releaseRead;
  let releaseDigest;
  File.prototype.arrayBuffer = function () {
    if (this.name !== 'slow-read.png') return readFile.call(this);
    return new Promise(resolve => { releaseRead = () => resolve(readFile.call(this)); });
  };
  crypto.subtle.digest = (algorithm, bytes) => {
    if (bytes[19] !== 2) return digest(algorithm, bytes);
    return new Promise(resolve => { releaseDigest = () => resolve(digest(algorithm, bytes)); });
  };
  choose('slow-read.png', 1);
  choose('slow-digest.png', 2);
  await waitFor(() => releaseRead && releaseDigest, 'File read and fingerprint were not both pending');
  check(upload().disabled, 'Upload remained enabled while fingerprinting');
  choose('latest.png', 3);
  await waitFor(() => text('#section-photo').includes('latest.png'), 'Newest file was not staged');
  const retainedKey = key();
  releaseRead();
  releaseDigest();
  await pause();
  check(text('#section-photo').includes('latest.png') && key() === retainedKey, 'An older file replaced the newest file/key');
  choose('identical.png', 3);
  await waitFor(() => text('#section-photo').includes('identical.png'), 'Identical file was not staged');
  check(key() === retainedKey, 'Identical bytes changed the retry key');

  const oldQrPath = '/credentials/qr/active-card-2';
  button('#section-qr', 'Use current card ID').click();
  await waitFor(() => document.querySelector('#qr-card-id-input').value === 'active-card-2', 'Pre-reissue QR autofill failed');
  verifyQr();
  reply(await take(oldQrPath, null), { valid: true });
  await waitFor(qrResult, 'Pre-reissue QR result did not render');
  const pdf = () => new Response('%PDF-1.7', { headers: { 'content-type': 'application/pdf' } });
  cardDownload().click();
  const stalePdf = await take(download);
  refreshCard();
  const staleRead = await take(card);
  upload().click();
  const submission = await take(photo);
  await waitFor(() => !qrResult(), 'Reissue kept a pre-upload QR result visible');
  verifyQr();
  const overlappingQr = await take(oldQrPath, null);
  check(submission.headers.get('idempotency-key') === retainedKey, 'Upload used a different key from the staged file');
  check(staleRead.signal.aborted && stalePdf.signal.aborted, 'Photo POST left stale card work active');
  stalePdf.resolve(pdf());
  await pause();
  check(downloadClicks.length === 0, 'A PDF from before the upload was saved');
  reply(submission, { cardId: 'active-card-3', version: 3 }, 202);
  const reconciliation = await take(card);
  check(overlappingQr.signal.aborted, 'Accepted reissue left an overlapping QR check active');
  reply(overlappingQr, { valid: true });
  check(cardDownload().disabled && !text('#section-card').includes('is in progress'), 'Receipt was treated as current card status');
  reply(reconciliation, { state: 'reissuing', version: 3 }, 202);
  reply(staleRead, ready('stale-after-upload', 2));
  await waitFor(() => text('#section-card').includes('reissue (v3)'), 'Status did not show authoritative reissue');
  check(!qrResult(), 'Late QR response restored a verdict after accepted reissue');
  check(!text('#section-card').includes('stale-after-upload'), 'Late ready response undid reissue');
  reply(await take(card), ready('active-card-3', 3));
  await waitFor(() => !cardDownload().disabled, 'Polling did not restore download after publication');

  for (const receipt of [{ cardId: 'active-card-3', version: 3 }, { cardId: 'history-card-2', version: 2 }]) {
    upload().click();
    reply(await take(photo), receipt, 202);
    const reread = await take(card);
    check(!text('#section-card').includes('is in progress'), 'Duplicate or historical receipt invented a reissue');
    reply(reread, ready('active-card-3', 3));
    await waitFor(() => !cardDownload().disabled, 'Current card did not remain downloadable after receipt');
  }
  cardDownload().click();
  (await take(download)).resolve(pdf());
  await waitFor(() => downloadClicks.length === 1, 'A current PDF did not start a browser download');
  check(downloadClicks[0].href.startsWith('blob:') && downloadClicks[0].name.endsWith('.pdf'), 'Download did not use a PDF blob URL');

  for (const [status, data] of [[202, { state: 'queued' }], [409, { error: 'Card changed during download' }]]) {
    cardDownload().click();
    reply(await take(download), data, status);
    reply(await take(card), ready('active-card-3', 3));
    await waitFor(() => cardDownload() && !cardDownload().disabled, 'Current card was unavailable after reconciliation');
    check(downloadClicks.length === 1, 'Non-PDF response triggered a save');
  }

  refreshCard();
  const preCommitCard = await take(card);
  upload().click();
  const interruptedPhoto = await take(photo);
  interruptedPhoto.reject(new TypeError('Connection lost before reissue commit'));
  reply(preCommitCard, ready('active-card-3', 3));
  await waitFor(retryUpload, 'Interrupted POST did not offer the same-key retry');
  check(preCommitCard.signal.aborted && cardDownload().disabled && fileInput.disabled && key() === retainedKey,
    'An unresolved POST did not keep its file and key or block the old PDF');
  refreshCard();
  cardDownload().click();
  await pause();
  check(!requests.some(request => request.path === card || request.path === download),
    'An unresolved POST allowed an early card reconciliation or PDF request');

  button('.ph-role-nav', 'Staff & scanning hub').click();
  await waitFor(() => !document.querySelector('#candidate-token-select'), 'Staff role did not replace the portal');
  button('.ph-role-nav', 'Candidate portal').click();
  await waitFor(retryUpload, 'Returning to the candidate role lost the unresolved upload');
  fileInput = document.querySelector('#candidate-photo-input');
  check(key() === retainedKey && cardDownload().disabled, 'Returning to the candidate role lost the key or download block');
  reply(await take('/admissions/me'), { id: 'demo-1' });
  reply(await take('/serving/result'), { candidateId: 'demo-1', status: 'unpublished' }, 202);
  reply(await take('/serving/result/revisions'), { candidateId: 'demo-1', revisions: [] });

  retryUpload().click();
  const gatewayRetry = await take(photo);
  check(gatewayRetry.headers.get('idempotency-key') === retainedKey, 'Retry changed the ambiguous request key');
  check(gatewayRetry.body.toString() === interruptedPhoto.body.toString(), 'Retry changed the submitted bytes');
  const qrInput = document.querySelector('#qr-card-id-input');
  function editQr(value) {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(qrInput, value);
    qrInput.dispatchEvent(new Event('input', { bubbles: true }));
  }
  editQr('active-card-3');
  await pause();
  verifyQr();
  reply(await take('/credentials/qr/active-card-3', null), { valid: true });
  await waitFor(qrResult, 'QR result during upload did not render');
  reply(gatewayRetry, { error: 'Gateway timeout' }, 504);
  await waitFor(retryUpload, 'Gateway timeout did not preserve retry state');
  check(!qrResult(), 'Ambiguous reissue kept an overlapping QR result visible');
  check(cardDownload().disabled && key() === retainedKey, 'Gateway timeout settled the ambiguous POST');

  retryUpload().click();
  const resolvedRetry = await take(photo);
  check(resolvedRetry.headers.get('idempotency-key') === retainedKey, 'Definitive retry used a different key');
  reply(resolvedRetry, { cardId: 'active-card-4', version: 4 }, 202);
  const afterRetry = await take(card);
  check(cardDownload().disabled, 'A receipt enabled the PDF before status reconciliation');
  reply(afterRetry, ready('active-card-4', 4));
  await waitFor(() => !cardDownload().disabled, 'The reconciled card did not restore PDF download');

  button('#section-qr', 'Use current card ID').click();
  await waitFor(() => qrInput.value === 'active-card-4', 'Autofill did not use the current card ID');
  button('#section-qr', 'Verify Card QR').click();
  const qrPath = '/credentials/qr/active-card-4';
  reply(await take(qrPath, null), { valid: true });
  await waitFor(() => text('#section-qr').includes('Checked ID:'), 'QR result did not render');
  editQr('different-card');
  await waitFor(() => !qrResult(), 'Editing the ID kept the previous QR result visible');
  verifyQr();
  const editedQr = await take('/credentials/qr/different-card', null);
  button('#section-qr', 'Use current card ID').click();
  await waitFor(() => editedQr.signal.aborted && qrInput.value === 'active-card-4', 'Autofill did not cancel the preceding QR check');
  reply(editedQr, { valid: true });
  verifyQr();
  const previousQr = await take(qrPath, null);

  cardDownload().click();
  const previousDownload = await take(download);
  button('#section-payment', 'Pay / Retry Exam Fee').click();
  const previousPayment = await take('/admissions/payments');
  button('#section-results', 'Refresh Results').click();
  const previousResult = await take('/serving/result');
  const previousHistory = await take('/serving/result/revisions');
  const currentSelect = document.querySelector('#candidate-token-select');
  currentSelect.value = 'demo-token-2';
  currentSelect.dispatchEvent(new Event('change', { bubbles: true }));
  const nextIdentity = await take('/admissions/me', 'demo-token-2');
  check(!document.body.textContent.includes('active-card-4') && !document.querySelector('.cp-file-summary') &&
    !document.querySelector('.cp-identity-status').textContent.includes('demo-1') && fileInput.value === '',
  'Candidate-specific data remained after the selector changed');
  check(qrInput.value === '' && !text('#section-qr').includes('Checked ID:') && button('#section-qr', 'Verify Card QR'),
    'Candidate switch did not clear the QR input, result or loading state');
  check([previousDownload, previousPayment, previousResult, previousHistory, previousQr].every(request => request.signal.aborted),
    'Candidate switch left old requests active');
  reply(previousQr, { valid: false });
  previousDownload.resolve(pdf());
  reply(previousPayment, { state: 'paid', provider_key: 'late-fee' });
  reply(previousResult, { candidateId: 'late-result' }, 202);
  reply(previousHistory, { candidateId: 'late-result', revisions: [] });
  reply(nextIdentity, { id: 'demo-2' });
  reply(await take(card, 'demo-token-2'), { state: 'awaiting-allocation' }, 202);
  reply(await take('/serving/result', 'demo-token-2'), { candidateId: 'demo-2', status: 'unpublished' }, 202);
  reply(await take('/serving/result/revisions', 'demo-token-2'), { candidateId: 'demo-2', revisions: [] });
  await waitFor(() => document.querySelector('.cp-identity-status').textContent.includes('demo-2'), 'New identity did not load');
  check(downloadClicks.length === 1 && !document.body.textContent.includes('late-fee') &&
    !document.body.textContent.includes('late-result') && !text('#section-qr').includes('Checked ID:'),
  'Late responses leaked across candidate sessions');

  button('#section-qr', 'Verify Card QR').click();
  await waitFor(() => text('#section-qr').includes('QR check failed'), 'Empty card identifier did not show a QR error');
  choose('second-candidate.png', 3);
  await waitFor(() => text('#section-photo').includes('second-candidate.png'), 'New candidate could not stage a photo');
  check(key() !== retainedKey, 'An idempotency key crossed candidate sessions');
  upload().click();
  const previousPhoto = await take(photo, 'demo-token-2');
  currentSelect.value = 'demo-token-3';
  currentSelect.dispatchEvent(new Event('change', { bubbles: true }));
  const thirdCard = await take(card, 'demo-token-3');
  check(!text('#section-qr').includes('QR check failed'), 'Candidate switch did not clear the QR error');
  check(previousPhoto.signal.aborted, 'Candidate switch did not abort the photo POST');
  reply(previousPhoto, { cardId: 'late-receipt', version: 7 }, 202);
  reply(thirdCard, ready('third-candidate-card', 1));
  await waitFor(() => text('#section-card').includes('third-candidate-card'), 'New candidate card did not load');
  check(!text('#section-photo').includes('late-receipt') && !requests.some(request =>
    request.path === card && request.headers.get('authorization') === 'Bearer demo-token-2'
  ), 'Old photo response appeared or refreshed the old candidate');
}

const dist = new URL('../../dist/', import.meta.url);
const index = readFileSync(new URL('index.html', dist), 'utf8');
const asset = index.match(/<script[^>]+src="\/([^"]+\.js)"/)?.[1];
assert.ok(asset, 'Run npm run build first.');
const bundle = readFileSync(new URL(asset, dist), 'utf8');
const directory = mkdtempSync(join(tmpdir(), 'candidate-browser-'));
try {
  const fixture = join(directory, 'index.html');
  writeFileSync(fixture, `<!doctype html><body><div id="root"></div><script>
    (${exercisePortal})().then(() => {
      document.body.dataset.candidateBrowser = 'passed';
    }).catch(error => {
      document.body.dataset.candidateBrowser = 'failed';
      document.body.prepend(document.createTextNode(error.stack || String(error)));
    });
  </script><script type="module">
    ${bundle.replaceAll('</script', '<\\/script')}
  </script></body>`);
  const executable = process.env.CHROME_BIN || (process.platform === 'darwin'
    ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
    : 'chromium');
  const browser = spawnSync(executable, [
    '--headless', '--no-first-run', '--no-default-browser-check',
    '--user-data-dir=' + join(directory, 'profile'), '--virtual-time-budget=30000',
    '--dump-dom', pathToFileURL(fixture).href,
  ], { encoding: 'utf8', timeout: 45000 });
  if (browser.error) throw browser.error;
  assert.equal(browser.status, 0, browser.stderr || String(browser.signal));
  const match = browser.stdout.match(/<body data-candidate-browser="(.*?)">([^<]*)/);
  assert.equal(match?.[1], 'passed', match?.[2] || 'Browser did not finish the candidate smoke test.');
  console.log('Candidate browser regressions passed.');
} finally {
  rmSync(directory, { recursive: true, force: true });
}
