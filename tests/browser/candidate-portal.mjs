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
  window.fetch = (path, init) => new Promise(resolve => {
    const headers = new Headers(init.headers);
    requests.push({ path, signal: init.signal, headers, resolve });
  });
  async function take(path, token = 'demo-token-1') {
    return waitFor(() => {
      const index = requests.findIndex(request =>
        request.path === path && request.headers.get('authorization') === 'Bearer ' + token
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
  const cardDownload = () => button('#section-card', 'Download Admit Card PDF');
  const refreshCard = () => button('#section-card', 'Refresh Status').click();
  const select = await waitFor(() => document.querySelector('#candidate-token-select'), 'Portal did not mount');
  const fileInput = document.querySelector('#candidate-photo-input');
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

  const pdf = () => new Response('%PDF-1.7', { headers: { 'content-type': 'application/pdf' } });
  cardDownload().click();
  const stalePdf = await take(download);
  refreshCard();
  const staleRead = await take(card);
  upload().click();
  const submission = await take(photo);
  check(submission.headers.get('idempotency-key') === retainedKey, 'Upload used a different key from the staged file');
  check(staleRead.signal.aborted && stalePdf.signal.aborted, 'Photo POST left stale card work active');
  stalePdf.resolve(pdf());
  await pause();
  check(downloadClicks.length === 0, 'A PDF from before the upload was saved');
  reply(submission, { cardId: 'active-card-3', version: 3 }, 202);
  const reconciliation = await take(card);
  check(cardDownload().disabled && !text('#section-card').includes('is in progress'), 'Receipt was treated as current card status');
  reply(reconciliation, { state: 'reissuing', version: 3 }, 202);
  reply(staleRead, ready('stale-after-upload', 2));
  await waitFor(() => text('#section-card').includes('reissue (v3)'), 'Status did not show authoritative reissue');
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

  cardDownload().click();
  const previousDownload = await take(download);
  button('#section-payment', 'Pay / Retry Exam Fee').click();
  const previousPayment = await take('/admissions/payments');
  button('#section-results', 'Refresh Results').click();
  const previousResult = await take('/serving/result');
  const previousHistory = await take('/serving/result/revisions');
  select.value = 'demo-token-2';
  select.dispatchEvent(new Event('change', { bubbles: true }));
  const nextIdentity = await take('/admissions/me', 'demo-token-2');
  check(!document.body.textContent.includes('active-card-3') && !document.querySelector('.cp-file-summary') &&
    !document.querySelector('.cp-identity-status').textContent.includes('demo-1') && fileInput.value === '',
  'Candidate-specific data remained after the selector changed');
  check([previousDownload, previousPayment, previousResult, previousHistory].every(request => request.signal.aborted),
    'Candidate switch left old requests active');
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
    !document.body.textContent.includes('late-result'), 'Late responses leaked across candidate sessions');

  choose('second-candidate.png', 3);
  await waitFor(() => text('#section-photo').includes('second-candidate.png'), 'New candidate could not stage a photo');
  check(key() !== retainedKey, 'An idempotency key crossed candidate sessions');
  upload().click();
  const previousPhoto = await take(photo, 'demo-token-2');
  select.value = 'demo-token-3';
  select.dispatchEvent(new Event('change', { bubbles: true }));
  const thirdCard = await take(card, 'demo-token-3');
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
