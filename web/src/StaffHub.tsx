import React, { useEffect, useRef, useState } from 'react';
import { networkErrorMessage } from './network-error.ts';
import {
  acceptedRecipients, api, isRecord, parseManifest, readUploadStatus, sha256File,
  StaffApiError, uploadPath, type JsonRecord, type UploadEntry, type UploadStatus,
} from './staff-api.js';
import './staff-hub.css';

function rows(value: unknown): JsonRecord[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function field(value: unknown, key: string): unknown {
  return isRecord(value) ? value[key] : undefined;
}

function message(error: unknown): string {
  return networkErrorMessage(error) ?? (error instanceof Error ? error.message : String(error));
}

function text(value: unknown, fallback = '-'): string {
  if (value === null || value === undefined || value === '') return fallback;
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

const owners = [
  { key: 'admissions', label: 'Admissions', countField: 'payments', countLabel: 'payments' },
  { key: 'credentials', label: 'Credentials', countField: null, countLabel: 'card records' },
  { key: 'assessment', label: 'Assessment', countField: 'roster', countLabel: 'roster entries' },
  { key: 'serving', label: 'Serving', countField: 'revisions', countLabel: 'revisions' },
] as const;

const overviewEndpoints = [
  ...owners.flatMap(({ key }) => [
    { key, path: `/${key}/admin/state` },
    { key: `${key}-jobs`, path: `/${key}/admin/jobs` },
  ]),
  { key: 'publications', path: '/assessment/publications' },
];

function count(value: unknown): number | string {
  return Array.isArray(value) ? value.length : 'Unavailable';
}

function useRequestScope() {
  const scope = useRef({ generation: 0, controller: null as AbortController | null });
  const generation = scope.current.generation;
  useEffect(() => () => scope.current.controller?.abort(), []);
  return {
    begin() {
      // A handler from an earlier render cannot start work in a new scope.
      if (generation !== scope.current.generation) return;
      scope.current.controller?.abort();
      const controller = new AbortController();
      scope.current.controller = controller;
      return controller.signal;
    },
    reset() {
      scope.current.generation++;
      scope.current.controller?.abort();
    },
  };
}

function Table({ columns, rows, empty = 'No records' }: {
  columns: { key: string; label: string }[];
  rows: JsonRecord[];
  empty?: string;
}) {
  if (!rows.length) return <div className="sh-empty">{empty}</div>;
  return (
    <div className="sh-table-wrap">
      <table className="sh-table">
        <thead><tr>{columns.map(column => <th key={column.key}>{column.label}</th>)}</tr></thead>
        <tbody>{rows.map((row, index) => (
          <tr key={`${row.id ?? row.candidate_id ?? row.sheetId ?? row.revision ?? ''}-${index}`}>
            {columns.map(column => <td key={column.key} title={text(row[column.key])}>{text(row[column.key])}</td>)}
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

function Panel({ title, loading, error, onRetry, children }: {
  title: string;
  loading?: boolean;
  error?: string;
  onRetry?: () => void;
  children: React.ReactNode;
}) {
  return (
    <section className="sh-panel">
      <div className="sh-panel-head">
        <h2>{title}</h2>
        {onRetry && <button className="sh-button sh-button-secondary sh-button-small" onClick={onRetry} disabled={loading}>Refresh</button>}
      </div>
      {loading && <div className="sh-loading" role="status">Loading...</div>}
      {!loading && error && (
        <div className="sh-error" role="alert">
          <span>{error}</span>{onRetry && <button className="sh-link" onClick={onRetry}>Retry</button>}
        </div>
      )}
      {!loading && !error && children}
    </section>
  );
}

export default function StaffHub() {
  const [active, setActive] = useState<'overview' | 'upload' | 'delivery'>('overview');
  const [adminToken, setAdminToken] = useState('');
  const [hubToken, setHubToken] = useState('');

  const [overviewLoading, setOverviewLoading] = useState(false);
  const [overview, setOverview] = useState<Record<string, unknown>>({});
  const [ownerErrors, setOwnerErrors] = useState<Record<string, string>>({});
  const overviewRequest = useRequestScope();
  const [workflowId, setWorkflowId] = useState('');
  const [workflowLoading, setWorkflowLoading] = useState(false);
  const [workflowError, setWorkflowError] = useState('');
  const [workflow, setWorkflow] = useState<JsonRecord | null>(null);
  const workflowRequest = useRequestScope();

  function clearWorkflow(id = '') {
    workflowRequest.reset();
    setWorkflowId(id);
    setWorkflowLoading(false);
    setWorkflowError('');
    setWorkflow(null);
  }

  async function loadOverview() {
    if (!adminToken) return;
    const signal = overviewRequest.begin();
    if (!signal) return;
    clearWorkflow();
    setOverviewLoading(true);
    setOverview({});
    setOwnerErrors({});
    const results = await Promise.allSettled(
      overviewEndpoints.map(({ path }) => api(path, adminToken, { signal })),
    );
    if (signal.aborted) return;
    const next: Record<string, unknown> = {};
    const errors: Record<string, string> = {};
    results.forEach((result, index) => {
      const { key } = overviewEndpoints[index];
      if (result.status === 'fulfilled') next[key] = result.value;
      else errors[key] = message(result.reason);
    });
    setOverview(next);
    setOwnerErrors(errors);
    setOverviewLoading(false);
  }

  async function loadWorkflow(id: string) {
    if (!adminToken) return;
    const signal = workflowRequest.begin();
    if (!signal) return;
    setWorkflowId(id);
    setWorkflow(null);
    setWorkflowError('');
    setWorkflowLoading(Boolean(id));
    if (!id) return;
    try {
      const detail = await api(`/assessment/workflows/${encodeURIComponent(id)}`, adminToken, { signal });
      if (!isRecord(detail) || detail.id !== id) throw new Error('Invalid workflow detail response');
      if (!signal.aborted) setWorkflow(detail);
    } catch (error) {
      if (!signal.aborted) setWorkflowError(message(error));
    } finally {
      if (!signal.aborted) setWorkflowLoading(false);
    }
  }

  const [sessionId, setSessionId] = useState('');
  const [hub, setHub] = useState('');
  const [manifestText, setManifestText] = useState('[]');
  const [uploadLoading, setUploadLoading] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [uploadStatus, setUploadStatus] = useState<UploadStatus | null>(null);
  const [missingFiles, setMissingFiles] = useState<Record<string, File | undefined>>({});
  const uploadRequest = useRequestScope();

  function clearUpload() {
    uploadRequest.reset();
    setUploadLoading(false);
    setUploadError('');
    setUploadStatus(null);
    setMissingFiles({});
  }

  async function loadUploadStatus(register = false) {
    if (!hubToken) return;
    const signal = uploadRequest.begin();
    if (!signal) return;
    const session = sessionId;
    setUploadLoading(true);
    setUploadError('');
    let registerError = '';
    try {
      uploadPath(session);
      if (register) {
        if (!hub.trim() || hub.trim().length > 100) throw new Error('Enter a hub identifier of up to 100 characters');
        const manifest = parseManifest(manifestText);
        setUploadStatus(null);
        setMissingFiles({});
        try {
          await api('/assessment/uploads', hubToken, {
            method: 'POST', signal,
            body: JSON.stringify({ sessionId: session, hub: hub.trim(), manifest }),
          });
        } catch (error) {
          registerError = message(error);
        }
      } else {
        setUploadStatus(null);
        setMissingFiles({});
      }
      if (signal.aborted) return;
      const status = await readUploadStatus(session, hubToken, signal);
      if (signal.aborted) return;
      setUploadStatus(status);
      if (registerError) setUploadError(`Registration response failed. Showing the session’s recorded receipts. ${registerError}`);
    } catch (error) {
      if (!signal.aborted) setUploadError([registerError, message(error)].filter(Boolean).join(' · '));
    } finally {
      if (!signal.aborted) setUploadLoading(false);
    }
  }

  async function uploadSheet(entry: UploadEntry, file: File) {
    if (!hubToken || uploadLoading || !uploadStatus?.missing.includes(entry) ||
        uploadStatus.sessionId !== sessionId) return;
    const signal = uploadRequest.begin();
    if (!signal) return;
    const session = uploadStatus.sessionId;
    setUploadError('');
    setUploadLoading(true);
    try {
      const digest = await sha256File(file);
      if (signal.aborted) return;
      if (digest !== entry.sha256) {
        throw new Error(`SHA256 mismatch for ${entry.sheetId}: file ${digest}, manifest ${entry.sha256}`);
      }
      let writeError = '';
      try {
        await api(`${uploadPath(session)}/${encodeURIComponent(entry.sheetId)}`, hubToken, {
          method: 'PUT', signal, headers: { 'Content-Type': 'application/octet-stream' }, body: file,
        });
      } catch (error) {
        writeError = message(error);
      }
      if (signal.aborted) return;
      // An interrupted response can follow a committed write. Use receipts to decide what is still missing.
      try {
        const status = await readUploadStatus(session, hubToken, signal);
        if (signal.aborted) return;
        setUploadStatus(status);
        if (status.missing.some(item => item.sheetId === entry.sheetId)) {
          setUploadError(writeError || `No upload receipt for ${entry.sheetId}. Retry the image.`);
        } else {
          setMissingFiles(previous => ({ ...previous, [entry.sheetId]: undefined }));
          if (writeError) setUploadError(`Receipt verified for ${entry.sheetId}. Upload response: ${writeError}`);
        }
      } catch (error) {
        if (signal.aborted) return;
        setUploadStatus(null);
        setMissingFiles({});
        setUploadError(`${writeError ? `${writeError}. ` : ''}Could not verify receipts. Use Check received before retrying. ${message(error)}`);
      }
    } catch (error) {
      if (!signal.aborted) setUploadError(message(error));
    } finally {
      if (!signal.aborted) setUploadLoading(false);
    }
  }

  const [revision, setRevision] = useState('');
  const [deliveryLoading, setDeliveryLoading] = useState(false);
  const [deliveryError, setDeliveryError] = useState('');
  const [deliveryUnavailable, setDeliveryUnavailable] = useState(false);
  const [delivery, setDelivery] = useState<JsonRecord | null>(null);
  const deliveryRequest = useRequestScope();

  function clearDelivery() {
    deliveryRequest.reset();
    setDeliveryLoading(false);
    setDeliveryError('');
    setDeliveryUnavailable(false);
    setDelivery(null);
  }

  function changeAdminToken(token: string) {
    overviewRequest.reset();
    setOverviewLoading(false);
    setOverview({});
    setOwnerErrors({});
    clearWorkflow();
    clearDelivery();
    setAdminToken(token);
  }

  async function loadDelivery() {
    if (!adminToken) return;
    const signal = deliveryRequest.begin();
    if (!signal) return;
    const trimmed = revision.trim();
    setDeliveryError('');
    setDeliveryUnavailable(false);
    setDelivery(null);
    if (!/^[1-9]\d*$/.test(trimmed) || !Number.isSafeInteger(Number(trimmed))) {
      setDeliveryError('Enter a positive publication revision');
      setDeliveryLoading(false);
      return;
    }
    setDeliveryLoading(true);
    try {
      const report = await api(`/delivery/admin/notices/${encodeURIComponent(trimmed)}`, adminToken, { signal });
      if (!isRecord(report) || report.revision !== Number(trimmed)) throw new Error('Invalid delivery report response');
      if (!signal.aborted) setDelivery(report);
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof StaffApiError && error.status === 404 && /No released notice audience/i.test(error.message)) {
        setDeliveryUnavailable(true);
      } else {
        setDeliveryError(message(error));
      }
    } finally {
      if (!signal.aborted) setDeliveryLoading(false);
    }
  }

  const missing = uploadStatus?.missing ?? [];

  return (
    <main className="staff-hub">
      <header className="sh-header">
        <div>
          <div className="sh-brand">ParikshaHub</div>
          <p>Staff and scanning operations</p>
        </div>
        <div className="sh-token-grid">
          <label htmlFor="staff-admin-token">Admin / internal token
            <input id="staff-admin-token" name="adminToken" type="password" value={adminToken} onChange={event => changeAdminToken(event.target.value)} placeholder="Synthetic admin token" autoComplete="off" />
          </label>
          <label htmlFor="staff-hub-token">Hub upload token
            <input id="staff-hub-token" name="hubToken" type="password" value={hubToken} onChange={event => { clearUpload(); setHubToken(event.target.value); }} placeholder="Synthetic internal token" autoComplete="off" />
          </label>
        </div>
      </header>

      <nav className="sh-tabs" aria-label="Staff portal sections">
        <button className={active === 'overview' ? 'active' : ''} onClick={() => { setMissingFiles({}); setActive('overview'); }}>Operations overview</button>
        <button className={active === 'upload' ? 'active' : ''} onClick={() => setActive('upload')}>Hub upload</button>
        <button className={active === 'delivery' ? 'active' : ''} onClick={() => { setMissingFiles({}); setActive('delivery'); }}>Delivery</button>
      </nav>

      {active === 'overview' && (
        <div className="sh-content">
          <div className="sh-toolbar">
            <div><h1>Operations overview</h1><p>Live owner snapshots and durable job queues</p></div>
            <button className="sh-button" onClick={loadOverview} disabled={overviewLoading || !adminToken}>
              {overviewLoading ? 'Loading...' : 'Load overview'}
            </button>
          </div>
          {overviewLoading && <div className="sh-loading" role="status">Loading owner states...</div>}
          {!overviewLoading && Object.keys(overview).length + Object.keys(ownerErrors).length === 0 && (
            <div className="sh-empty sh-empty-large">Enter a synthetic admin token, then load the overview.</div>
          )}
          {!overviewLoading && Object.keys(overview).length + Object.keys(ownerErrors).length > 0 && (
            <>
              <div className="sh-owner-grid">
                {owners.map(owner => {
                  const state = overview[owner.key];
                  const jobKey = `${owner.key}-jobs`;
                  const jobs = field(overview[jobKey], 'jobs');
                  const alerts = field(overview[jobKey], 'alerts');
                  return (
                    <Panel key={owner.key} title={owner.label} onRetry={loadOverview}>
                      <div className="sh-stat-row">
                        <div className="sh-stat"><strong>{count(owner.countField ? field(state, owner.countField) : state)}</strong><span>{owner.countLabel}</span></div>
                        <div className="sh-stat"><strong>{count(jobs)}</strong><span>jobs</span></div>
                        <div className="sh-stat"><strong>{count(alerts)}</strong><span>alerts</span></div>
                      </div>
                      {ownerErrors[owner.key] && <div className="sh-error" role="alert">State: {ownerErrors[owner.key]}</div>}
                      {ownerErrors[jobKey] && <div className="sh-error" role="alert">Jobs and alerts: {ownerErrors[jobKey]}</div>}
                      {rows(alerts).length > 0 && <Table columns={[
                        { key: 'reason', label: 'Alert' }, { key: 'job_id', label: 'Job' }, { key: 'created_at', label: 'Created at' },
                      ]} rows={rows(alerts)} />}
                      {rows(jobs).length > 0 && <Table columns={[
                        { key: 'id', label: 'Job' }, { key: 'kind', label: 'Type' }, { key: 'state', label: 'Status' }, { key: 'attempts', label: 'Attempts' },
                      ]} rows={rows(jobs)} />}
                    </Panel>
                  );
                })}
              </div>
              <Panel title="Assessment detail" onRetry={loadOverview} error={ownerErrors.assessment}>
                {isRecord(overview.assessment) ? (
                  <>
                    <div className="sh-detail-grid">
                      <div><h3>Roster</h3><Table columns={[{ key: 'candidate_id', label: 'Candidate' }, { key: 'shift', label: 'Shift' }]} rows={rows(overview.assessment.roster)} empty="No roster" /></div>
                      <div><h3>Sheets</h3><Table columns={[{ key: 'id', label: 'Sheet' }, { key: 'candidate_id', label: 'Candidate' }, { key: 'state', label: 'State' }]} rows={rows(overview.assessment.sheets)} empty="No sheets" /></div>
                      <div><h3>Conflicts</h3><Table columns={[{ key: 'sheet_id', label: 'Sheet' }, { key: 'reason', label: 'Reason' }]} rows={rows(overview.assessment.conflicts)} empty="No conflicts" /></div>
                      <div>
                        <h3>Workflows</h3><Table columns={[{ key: 'id', label: 'Workflow' }, { key: 'state', label: 'State' }, { key: 'key_version', label: 'Key' }]} rows={rows(overview.assessment.workflows)} empty="No workflows" />
                        {rows(overview.assessment.workflows).length > 0 && (
                          <label>Inspect workflow
                            <select value={workflowId} onChange={event => void loadWorkflow(event.target.value)}>
                              <option value="">Select a workflow</option>
                              {rows(overview.assessment.workflows).map(row => (
                                <option key={String(row.id)} value={String(row.id)}>{text(row.id)}</option>
                              ))}
                            </select>
                          </label>
                        )}
                      </div>
                    </div>
                    {workflowId && <Panel title="Workflow detail" loading={workflowLoading} error={workflowError} onRetry={() => void loadWorkflow(workflowId)}>
                      {workflow && (
                        <div className="sh-detail-grid">
                          <div>
                            <h3>Unresolved sheets</h3>
                            <Table columns={[{ key: 'sheetId', label: 'Sheet' }, { key: 'candidateId', label: 'Candidate' }, { key: 'shift', label: 'Shift' }, { key: 'state', label: 'State' }]} rows={rows(workflow.missing)} empty={Array.isArray(workflow.missing) ? 'No unresolved sheets' : 'Unresolved sheets unavailable'} />
                          </div>
                          <div>
                            <h3>Scores</h3>
                            <Table columns={[{ key: 'sheet_id', label: 'Sheet' }, { key: 'quarters', label: 'Quarter points' }, { key: 'wrong', label: 'Wrong' }, { key: 'key_version', label: 'Key' }]} rows={rows(workflow.scores)} empty={Array.isArray(workflow.scores) ? 'No scores' : 'Scores unavailable'} />
                          </div>
                          <div>
                            <h3>Normalisation</h3>
                            {isRecord(workflow.normalisation) ? (
                              <>
                                <div className="sh-table-wrap"><pre>{JSON.stringify(workflow.normalisation.parameters, null, 2)}</pre></div>
                                <Table columns={[{ key: 'rank', label: 'Rank' }, { key: 'candidateId', label: 'Candidate' }, { key: 'shift', label: 'Shift' }, { key: 'normalised', label: 'Normalised score' }]} rows={rows(workflow.normalisation.results)} empty={Array.isArray(workflow.normalisation.results) ? 'No normalised results' : 'Normalised results unavailable'} />
                                <p>Digest {text(workflow.normalisation.digest)}</p>
                              </>
                            ) : <div className="sh-empty">{workflow.normalisation === null ? 'Normalisation pending' : 'Normalisation unavailable'}</div>}
                          </div>
                        </div>
                      )}
                    </Panel>}
                  </>
                ) : <div className="sh-empty">Assessment state unavailable</div>}
              </Panel>
              <div className="sh-detail-grid sh-detail-bottom">
                <Panel title="Admissions" onRetry={loadOverview} error={ownerErrors.admissions}>
                  {isRecord(overview.admissions) ? (
                    <>
                      <h3>Payments</h3><Table columns={[{ key: 'candidate_id', label: 'Candidate' }, { key: 'state', label: 'State' }]} rows={rows(overview.admissions.payments)} empty="No payments" />
                      <h3>Allocations</h3><Table columns={[{ key: 'candidate_id', label: 'Candidate' }, { key: 'shift', label: 'Shift' }]} rows={rows(overview.admissions.allocations)} empty="No allocations" />
                      <h3>Allocation runs</h3><Table columns={[{ key: 'id', label: 'Run' }, { key: 'policy', label: 'Policy' }, { key: 'input_hash', label: 'Input hash' }, { key: 'output_hash', label: 'Output hash' }]} rows={rows(overview.admissions.runs)} empty={Array.isArray(overview.admissions.runs) ? 'No allocation runs' : 'Allocation runs unavailable'} />
                      <h3>Allocation verifications</h3><Table columns={[{ key: 'run_id', label: 'Run' }, { key: 'job_id', label: 'Job' }, { key: 'matches', label: 'Matches' }, { key: 'error', label: 'Error' }]} rows={rows(overview.admissions.verifications)} empty={Array.isArray(overview.admissions.verifications) ? 'No allocation verifications' : 'Allocation verifications unavailable'} />
                    </>
                  ) : <div className="sh-empty">State unavailable</div>}
                </Panel>
                <Panel title="Credentials" onRetry={loadOverview} error={ownerErrors.credentials}>
                  <Table columns={[{ key: 'candidate_id', label: 'Candidate' }, { key: 'state', label: 'State' }, { key: 'version', label: 'Version' }]} rows={rows(overview.credentials)} empty={Array.isArray(overview.credentials) ? 'No credentials' : 'State unavailable'} />
                </Panel>
                <Panel title="Publications" onRetry={loadOverview} error={ownerErrors.publications}>
                  <Table columns={[{ key: 'revision', label: 'Revision' }, { key: 'workflow_id', label: 'Workflow' }, { key: 'publish_at', label: 'Publish at' }]} rows={rows(overview.publications)} empty={Array.isArray(overview.publications) ? 'No publications' : 'Publications unavailable'} />
                </Panel>
                <Panel title="Serving" onRetry={loadOverview} error={ownerErrors.serving}>
                  {isRecord(overview.serving) ? (
                    <>
                      <h3>Revisions</h3><Table columns={[{ key: 'revision', label: 'Revision' }, { key: 'workflow_id', label: 'Workflow' }, { key: 'count', label: 'Count' }]} rows={rows(overview.serving.revisions)} empty={Array.isArray(overview.serving.revisions) ? 'No revisions' : 'Revisions unavailable'} />
                      <p className="sh-clock">Clock: {text(overview.serving.clock)}</p>
                    </>
                  ) : <div className="sh-empty">State unavailable</div>}
                </Panel>
              </div>
            </>
          )}
        </div>
      )}

      {active === 'upload' && (
        <div className="sh-content">
          <div className="sh-toolbar"><div><h1>Hub upload</h1><p>Register a board-issued manifest, verify the exact image digest, then upload</p></div></div>
          <Panel title="Upload manifest">
            <div className="sh-form-grid">
              <label htmlFor="staff-session-id">Session ID<input id="staff-session-id" name="sessionId" value={sessionId} onChange={event => { clearUpload(); setSessionId(event.target.value); }} placeholder="Board session ID" /></label>
              <label htmlFor="staff-hub">Hub<input id="staff-hub" name="hub" value={hub} onChange={event => setHub(event.target.value)} placeholder="Hub identifier" /></label>
            </div>
            <label className="sh-manifest-label" htmlFor="staff-manifest">Manifest JSON
              <textarea id="staff-manifest" name="manifest" value={manifestText} onChange={event => setManifestText(event.target.value)} spellCheck={false} rows={8} />
            </label>
            <div className="sh-actions">
              <button className="sh-button" onClick={() => void loadUploadStatus(true)} disabled={uploadLoading || !hubToken}>Register manifest</button>
              <button className="sh-button sh-button-secondary" onClick={() => void loadUploadStatus()} disabled={uploadLoading || !hubToken}>Check received</button>
            </div>
            <p className="sh-clock">To resume an interrupted upload, enter the session ID and hub token, then check received receipts.</p>
          </Panel>
          {uploadLoading && <div className="sh-loading" role="status">Working...</div>}
          {uploadError && <div className="sh-error" role="alert">{uploadError}</div>}
          {uploadStatus && (
            <Panel title="Upload status">
              <div className="sh-stat-row">
                <div className="sh-stat"><strong>{uploadStatus.received}</strong><span>received</span></div>
                <div className="sh-stat"><strong>{missing.length}</strong><span>missing</span></div>
              </div>
              {missing.length === 0 ? (
                <div className="sh-success">All manifest sheets have upload receipts.</div>
              ) : (
                <div className="sh-upload-list">
                  {missing.map(entry => (
                    <div className="sh-upload-row" key={entry.sheetId}>
                      <div><strong>{entry.sheetId}</strong><span>{entry.candidateId} / shift {entry.shift}</span><span>SHA-256 {entry.sha256}</span></div>
                      <input id={`staff-sheet-image-${entry.sheetId}`} name={`sheetImage-${entry.sheetId}`} aria-label={`Image for ${entry.sheetId}`} type="file" disabled={uploadLoading} onChange={event => {
                        const file = event.target.files?.[0];
                        setMissingFiles(previous => ({ ...previous, [entry.sheetId]: file }));
                      }} />
                      <button className="sh-button sh-button-secondary sh-button-small" disabled={uploadLoading || !missingFiles[entry.sheetId]} onClick={() => {
                        const file = missingFiles[entry.sheetId];
                        if (file) void uploadSheet(entry, file);
                      }}>Upload image</button>
                    </div>
                  ))}
                </div>
              )}
            </Panel>
          )}
        </div>
      )}

      {active === 'delivery' && (
        <div className="sh-content">
          <div className="sh-toolbar"><div><h1>Delivery evidence</h1><p>Provider acceptance is separate from candidate confirmation</p></div></div>
          <Panel title="Release revision">
            <div className="sh-inline-form">
              <label htmlFor="staff-revision">Revision<input id="staff-revision" name="revision" inputMode="numeric" value={revision} onChange={event => { clearDelivery(); setRevision(event.target.value); }} placeholder="1" /></label>
              <button className="sh-button" onClick={loadDelivery} disabled={deliveryLoading || !adminToken}>Inspect revision</button>
            </div>
          </Panel>
          {deliveryLoading && <div className="sh-loading" role="status">Loading delivery evidence...</div>}
          {deliveryError && <div className="sh-error" role="alert">{deliveryError}</div>}
          {deliveryUnavailable && <div className="sh-empty" role="status">404 · No released audience for this revision</div>}
          {delivery && (
            <Panel title={`Revision ${text(delivery.revision)}`} onRetry={loadDelivery} loading={deliveryLoading}>
              <div className="sh-stat-row">
                <div className="sh-stat"><strong>{text(delivery.expectedCount, 'Unavailable')}</strong><span>expected</span></div>
                <div className="sh-stat"><strong>{text(delivery.intentCount, 'Unavailable')}</strong><span>intents</span></div>
                <div className="sh-stat"><strong>{text(acceptedRecipients(delivery), 'Unavailable')}</strong><span>provider-accepted recipients</span></div>
                <div className="sh-stat"><strong>{text(delivery.confirmed, 'Unavailable')}</strong><span>confirmed</span></div>
                <div className="sh-stat"><strong>{text(delivery.missingIntents, 'Unavailable')}</strong><span>missing intents</span></div>
              </div>
              {delivery.audienceComplete === false && <div className="sh-error">The released audience is incomplete. Review the recorded intents and the expected audience size.</div>}
              <Table
                columns={[
                  { key: 'candidateId', label: 'Candidate' },
                  { key: 'status', label: 'Status' },
                  { key: 'routeReason', label: 'Route' },
                  { key: 'confirmedAt', label: 'Confirmed at' },
                  { key: 'deliveredAt', label: 'Delivered at' },
                ]}
                rows={rows(delivery.candidates)}
                empty={Array.isArray(delivery.candidates) ? "No recorded candidate intents" : "Candidate intents unavailable"}
              />
            </Panel>
          )}
        </div>
      )}
    </main>
  );
}
