import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import StaffHub from '../../web/src/StaffHub.js';

const staff = document.querySelector<HTMLDivElement>('#staff')!;
const output = document.querySelector<HTMLPreElement>('#results')!;
const sheet = {
  sheetId: 'exam-2026-demo-1-shift-1', candidateId: 'demo-1', shift: 'shift-1',
  sha256: '0c1dc7f17be5daf6fb1efcb5e68dde6ddf1910251a057ccdbf97387229629f8c',
};
const image = Uint8Array.of(0, 255, 128, 10, 13, 0);

function check(condition: unknown, detail: string): asserts condition {
  if (!condition) throw new Error(detail);
}

function visible(text: string) {
  return Boolean(staff.textContent?.includes(text));
}

function control<T extends Element>(label: string, selector: string): T {
  const wrapper = [...staff.querySelectorAll('label')].find(node => node.firstChild?.textContent?.trim() === label);
  const element = wrapper?.querySelector<T>(selector);
  check(element, `Missing control ${label}`);
  return element;
}

function type(label: string, value: string, selector = 'input') {
  const element = control<HTMLInputElement | HTMLTextAreaElement>(label, selector);
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value')?.set;
  flushSync(() => {
    setter?.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

function click(label: string) {
  const button = [...staff.querySelectorAll('button')].find(node => node.textContent === label);
  check(button && !button.disabled, `Missing or disabled button ${label}`);
  flushSync(() => button.click());
}

function chooseWorkflow(id: string) {
  const select = control<HTMLSelectElement>('Inspect workflow', 'select');
  flushSync(() => {
    select.value = id;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

function chooseImage(bytes = image) {
  const file = staff.querySelector<HTMLInputElement>('input[type=file]');
  check(file, 'Missing image picker');
  const transfer = new DataTransfer();
  transfer.items.add(new File([new Uint8Array(bytes)], 'scan.pgm'));
  flushSync(() => {
    file.files = transfer.files;
    file.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

async function until(predicate: () => unknown, detail: string) {
  for (let count = 0; count < 150; count++) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw new Error(detail);
}

async function settle() {
  await new Promise(resolve => setTimeout(resolve, 40));
}

function deferred() {
  let resolve!: (value: Response) => void;
  const promise = new Promise<Response>(done => { resolve = done; });
  return { promise, resolve };
}

function requestStub(handler: (path: string, options: RequestInit) => Response | Promise<Response>) {
  globalThis.fetch = async (path, options = {}) => handler(String(path), options);
}

function openHub(session: string) {
  type('Hub upload token', 'hub-a');
  click('Hub upload');
  type('Session ID', session);
}

async function resumeAndVerifyBytes() {
  const sessionId = ' board session ';
  const sessionPath = '/assessment/uploads/%20board%20session%20';
  let registrations = 0;
  let writes = 0;
  let reads = 0;
  requestStub(async (path, options) => {
    if (path === '/assessment/uploads' && options.method === 'POST') {
      check(typeof options.body === 'string' && JSON.parse(options.body).sessionId === sessionId,
        'Registration changed the session ID');
      registrations++;
      return Response.json({});
    }
    if (path === sessionPath && !options.method) {
      reads++;
      return Response.json(writes ? { missing: [], received: 1 } : { missing: [sheet], received: 0 });
    }
    check(path === `${sessionPath}/${sheet.sheetId}` && options.method === 'PUT', `Unexpected request ${path}`);
    check(new Headers(options.headers).get('Authorization') === 'Bearer hub-a', 'Missing hub authorization');
    check(new Headers(options.headers).get('Content-Type') === 'application/octet-stream', 'Wrong binary content type');
    check(options.body instanceof File, 'Upload did not retain binary file');
    const bytes = [...new Uint8Array(await options.body.arrayBuffer())];
    check(bytes.toString() === [...image].toString(), 'Binary bytes changed');
    writes++;
    throw new TypeError('Response interrupted after acceptance');
  });

  openHub(sessionId);
  click('Check received');
  await until(() => visible(sheet.sheetId), 'Resume did not render the server sheet with the empty draft');
  type('Manifest JSON', '{broken', 'textarea');
  check(visible(sheet.sheetId), 'Edited JSON removed the known receipt status');
  type('Hub', 'board-hub');
  click('Register manifest');
  await until(() => visible('Manifest must be valid JSON'), 'Invalid draft was not reported');
  type('Manifest JSON', JSON.stringify([sheet]), 'textarea');
  click('Register manifest');
  await until(() => visible(sheet.sheetId) && !visible('Working...'), 'Exact session did not load after registration');
  check(registrations === 1, 'Expected one registration with the exact session ID');
  chooseImage(Uint8Array.of(1, 2, 3));
  click('Upload image');
  await until(() => visible('SHA256 mismatch'), 'Invalid digest was not reported');
  check(writes === 0, 'Digest mismatch reached the owner');
  chooseImage();
  click('Upload image');
  await until(() => visible('All manifest sheets have upload receipts.'), 'Interrupted response was not reconciled against receipts');
  check(Number(writes) === 1 && reads === 3, 'Expected one binary write and three receipt reads');
}

async function fenceHubRequests() {
  const oldReceipts = deferred();
  const put = deferred();
  const newReceipts = deferred();
  const signals: AbortSignal[] = [];
  let calls = 0;
  requestStub((path, options) => {
    check(options.signal, 'Missing hub abort signal');
    signals.push(options.signal);
    calls++;
    if (calls === 1) return oldReceipts.promise;
    if (calls === 2) return Response.json({ missing: [sheet], received: 0 });
    if (calls === 3) {
      check(path === `/assessment/uploads/new/${sheet.sheetId}` && options.method === 'PUT', 'Upload was not bound to the checked session');
      return put.promise;
    }
    return newReceipts.promise;
  });

  openHub('old');
  click('Check received');
  type('Session ID', 'new');
  check(signals[0].aborted && !visible('Working...'), 'Session change did not cancel the old read');
  click('Check received');
  await until(() => visible(sheet.sheetId), 'New session did not load');
  oldReceipts.resolve(Response.json({ missing: [], received: 999 }));
  await settle();
  check(!visible('999') && visible(sheet.sheetId), 'Old session read overwrote current status');

  chooseImage();
  click('Upload image');
  await until(() => calls === 3, 'PUT did not start');
  type('Hub upload token', 'hub-b');
  check(signals[2].aborted && !visible(sheet.sheetId), 'Hub token change did not clear status and abort PUT');
  click('Check received');
  put.resolve(Response.json({ accepted: true }));
  await settle();
  check(calls === 4 && !visible(sheet.sheetId), 'Old PUT continued to a refresh or wrote into the new scope');
  newReceipts.resolve(Response.json({ missing: [sheet], received: 2 }));
  await until(() => visible(sheet.sheetId), 'New token receipts did not render');
  const upload = [...staff.querySelectorAll('button')].find(button => button.textContent === 'Upload image');
  check(upload?.disabled, 'Old file selection survived a hub token change');
  chooseImage();
  const readFile = File.prototype.arrayBuffer;
  let finishDigest!: () => void;
  try {
    File.prototype.arrayBuffer = function () {
      return new Promise<ArrayBuffer>((resolve, reject) => {
        finishDigest = () => void readFile.call(this).then(resolve, reject);
      });
    };
    click('Upload image');
    check(finishDigest, 'The digest did not start');
    type('Session ID', 'changed-during-hash');
    finishDigest();
    await settle();
    check(calls === 4 && !visible(sheet.sheetId), 'A digest from the old session started an upload');
  } finally {
    File.prototype.arrayBuffer = readFile;
  }
}

async function fenceAdminRequests() {
  const oldState = deferred();
  const oldWorkflow = deferred();
  const signals: AbortSignal[] = [];
  requestStub((path, options) => {
    check(options.signal, 'Missing admin abort signal');
    const token = new Headers(options.headers).get('Authorization');
    if (token === 'Bearer admin-a') {
      signals.push(options.signal);
      return oldState.promise;
    }
    if (path === '/assessment/workflows/workflow-old') {
      signals.push(options.signal);
      return oldWorkflow.promise;
    }
    if (path === '/assessment/workflows/workflow-new') return Response.json({
      id: 'workflow-new',
      missing: [{ ...sheet, state: 'ingest_failed' }],
      scores: [{ sheet_id: sheet.sheetId, quarters: 12, wrong: 2, key_version: 3 }],
      normalisation: { parameters: { rule: 'population-v1-zero-to-overall-mean' }, results: [{ candidateId: 'demo-1', normalised: 18, rank: 1 }], digest: 'digest-example' },
    });
    if (path === '/admissions/admin/state') return Response.json({
      payments: [], allocations: [], runs: [{ id: 'run-example', policy: 'policy-example' }],
      verifications: [{ run_id: 'run-example', matches: false, error: 'Verification mismatch' }],
    });
    if (path === '/credentials/admin/state') return new Response('Unauthorized', { status: 401 });
    if (path === '/assessment/admin/state') return Response.json({
      roster: [], sheets: [], conflicts: [], workflows: [{ id: 'workflow-old' }, { id: 'workflow-new' }],
    });
    if (path === '/serving/admin/state') return Response.json({ revisions: [{ revision: 1 }, { revision: 2 }], clock: '2026-12-06T00:00:00Z' });
    if (path === '/assessment/publications') return Response.json([]);
    return Response.json({ jobs: [], alerts: [{ job_id: 'job-example', reason: 'Queue exhausted', created_at: '2026-12-06T00:00:00Z' }] });
  });

  type('Admin / internal token', 'admin-a');
  click('Load overview');
  type('Admin / internal token', 'admin-b');
  check(signals.length === 9 && signals.every(signal => signal.aborted), 'Admin token did not cancel all owner requests');
  click('Load overview');
  await until(() => visible('Verification mismatch'), 'New overview failed to render allocations');
  check(visible('401 Unauthorized') && visible('job-example'), 'Partial owner error or alert job was hidden');
  const serving = [...staff.querySelectorAll('.sh-stat')].find(stat => stat.querySelector('span')?.textContent === 'revisions');
  check(serving?.querySelector('strong')?.textContent === '2', 'Serving revision count did not use revisions');
  oldState.resolve(Response.json([{ candidate_id: 'old-owner-data' }]));
  await settle();
  check(!visible('old-owner-data') && visible('Verification mismatch'), 'Stale owner data was rendered');

  chooseWorkflow('workflow-old');
  chooseWorkflow('workflow-new');
  check(signals[9]?.aborted, 'Workflow selection did not cancel the previous detail request');
  await until(() => visible('digest-example'), 'Workflow normalisation did not render');
  check(visible('ingest_failed') && visible('Quarter points'), 'Workflow scores or missing sheets did not render');
  oldWorkflow.resolve(Response.json({ id: 'workflow-old', missing: [], scores: [], normalisation: { digest: 'old-workflow-data' } }));
  await settle();
  check(!visible('old-workflow-data'), 'Stale workflow detail was rendered');
  type('Admin / internal token', 'admin-c');
  check(!visible('Verification mismatch') && !visible('digest-example'), 'Admin token change did not immediately clear scoped data');
}

async function fenceDeliveryRequests() {
  const oldReport = deferred();
  const nextReport = deferred();
  const signals: AbortSignal[] = [];
  requestStub((path, options) => {
    check(options.signal, 'Missing delivery abort signal');
    signals.push(options.signal);
    if (path.endsWith('/1')) return oldReport.promise;
    if (path.endsWith('/2') && new Headers(options.headers).get('Authorization') === 'Bearer admin-a') return nextReport.promise;
    if (path.endsWith('/2')) return Response.json({
      revision: 2, cutoff: '2026-12-06T12:00:00Z', expectedCount: 3, intentCount: 0,
      confirmed: 0, missingIntents: 3, audienceComplete: false, candidates: [],
    });
    return Response.json({ error: 'Error: No released notice audience' }, { status: 404 });
  });

  type('Admin / internal token', 'admin-a');
  click('Delivery');
  type('Revision', '1');
  click('Inspect revision');
  type('Revision', '2');
  check(signals[0].aborted && !visible('Loading delivery evidence'), 'Revision change did not cancel the old report');
  click('Inspect revision');
  type('Admin / internal token', 'admin-b');
  check(signals[1].aborted, 'Admin token change did not cancel the delivery report');
  click('Inspect revision');
  await until(() => visible('No recorded candidate intents'), 'Released revision with no intents was not rendered');
  check(visible('incomplete') && !visible('No released audience'), 'Incomplete released audience was confused with a 404');
  oldReport.resolve(Response.json({ revision: 1, expectedCount: 912 }));
  nextReport.resolve(Response.json({ revision: 2, expectedCount: 913 }));
  await settle();
  check(!visible('912') && !visible('913'), 'Stale delivery data was rendered');
  type('Revision', '3');
  check(!visible('missing intents'), 'Old delivery counts remained after revision change');
  click('Inspect revision');
  await until(() => visible('404 · No released audience'), 'No released audience was not rendered');
  check(!visible('missing intents'), 'A 404 manufactured counts');
}

async function run() {
  const actualFetch = globalThis.fetch;
  let failed = false;
  for (const [name, verify] of [
    ['Resume, digest, exact bytes and receipt reconciliation', resumeAndVerifyBytes],
    ['Hub session and token fencing', fenceHubRequests],
    ['Overview, partial failures and workflow fencing', fenceAdminRequests],
    ['Delivery revision, token and 404 handling', fenceDeliveryRequests],
  ] as const) {
    const root = createRoot(staff);
    try {
      flushSync(() => root.render(<StaffHub />));
      await verify();
      output.append(`PASS ${name}\n`);
    } catch (error) {
      failed = true;
      output.append(`FAIL ${name}: ${String(error)}\n`);
    } finally {
      root.unmount();
      globalThis.fetch = actualFetch;
    }
  }
  output.dataset.status = failed ? 'failed' : 'passed';
}

void run();
