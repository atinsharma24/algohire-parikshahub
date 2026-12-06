import React, { useCallback, useEffect, useRef, useState } from 'react';
import './staff-hub.css';

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function text(value: unknown, fallback = '-'): string {
  if (value === null || value === undefined || value === '') return fallback;
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

async function readResponse(response: Response): Promise<unknown> {
  const raw = await response.text();
  if (!response.ok) {
    if (response.status === 401) throw new Error('401 Unauthorized');
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (isRecord(parsed) && typeof parsed.error === 'string') throw new Error(parsed.error);
        throw new Error(JSON.stringify(parsed));
      } catch (error) {
        if (error instanceof Error && error.message !== raw) throw error;
        throw new Error(raw);
      }
    }
    throw new Error(`Request failed (${response.status})`);
  }
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

async function api(path: string, token: string, options: RequestInit = {}): Promise<unknown> {
  const headers = new Headers(options.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (options.body && typeof options.body === 'string') headers.set('Content-Type', 'application/json');
  const response = await fetch(path, { ...options, headers });
  return readResponse(response);
}

function getRows(value: unknown): JsonRecord[] {
  if (Array.isArray(value)) return value.filter(isRecord);
  if (isRecord(value)) {
    for (const key of ['jobs', 'alerts', 'faults', 'rows', 'roster', 'sheets', 'workflows', 'allocations', 'payments', 'runs', 'verifications', 'publications']) {
      if (Array.isArray(value[key])) return value[key].filter(isRecord);
    }
  }
  return [];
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
          <tr key={String(row.id ?? row.candidate_id ?? row.sheetId ?? row.revision ?? index)}>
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

type UploadEntry = { sheetId: string; candidateId: string; shift: string; sha256: string };

async function sha256File(file: File): Promise<string> {
  const bytes = await file.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest)).map(byte => byte.toString(16).padStart(2, '0')).join('');
}

export default function StaffHub() {
  const [active, setActive] = useState<'overview' | 'upload' | 'delivery'>('overview');
  const [adminToken, setAdminToken] = useState('');
  const [hubToken, setHubToken] = useState('');

  const [overviewLoading, setOverviewLoading] = useState(false);
  const [overviewError, setOverviewError] = useState('');
  const [overview, setOverview] = useState<Record<string, unknown>>({});
  const overviewRequest = useRef(0);

  const loadOverview = useCallback(async () => {
    if (!adminToken) {
      setOverviewError('Enter the synthetic admin token to load owner states.');
      setOverview({});
      return;
    }
    const requestId = ++overviewRequest.current;
    setOverviewLoading(true);
    setOverviewError('');
    const owners = ['admissions', 'credentials', 'assessment', 'serving'] as const;
    const next: Record<string, unknown> = {};
    try {
      const requests = await Promise.all([
        ...owners.map(async owner => [owner, await api(`/${owner}/admin/state`, adminToken)] as const),
        ...owners.map(async owner => [`${owner}-jobs`, await api(`/${owner}/admin/jobs`, adminToken)] as const),
        ['publications', await api('/assessment/publications', adminToken)] as const,
      ]);
      if (requestId !== overviewRequest.current) return;
      requests.forEach(([key, value]) => { next[key] = value; });
      setOverview(next);
    } catch (error) {
      if (requestId === overviewRequest.current) setOverviewError(error instanceof Error ? error.message : String(error));
    } finally {
      if (requestId === overviewRequest.current) setOverviewLoading(false);
    }
  }, [adminToken]);

  useEffect(() => {
    overviewRequest.current++;
    setOverviewLoading(false);
    setOverviewError(adminToken ? '' : 'Enter the synthetic admin token to load owner states.');
    setOverview({});
  }, [adminToken]);

  const [sessionId, setSessionId] = useState('');
  const [hub, setHub] = useState('');
  const [manifestText, setManifestText] = useState('[]');
  const [uploadLoading, setUploadLoading] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [uploadStatus, setUploadStatus] = useState<JsonRecord | null>(null);
  const [missingFiles, setMissingFiles] = useState<Record<string, File>>({});
  const [sheetResults, setSheetResults] = useState<Record<string, string>>({});
  const uploadRequest = useRef(0);

  const parseManifest = useCallback((): UploadEntry[] => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(manifestText);
    } catch {
      throw new Error('Manifest must be valid JSON');
    }
    if (!Array.isArray(parsed)) throw new Error('Manifest must be a JSON array');
    const seen = new Set<string>();
    return parsed.map((entry, index) => {
      if (!isRecord(entry)) throw new Error(`Manifest entry ${index + 1} must be an object`);
      const sheetId = typeof entry.sheetId === 'string' ? entry.sheetId : '';
      const candidateId = typeof entry.candidateId === 'string' ? entry.candidateId : '';
      const shift = typeof entry.shift === 'string' ? entry.shift : '';
      const sha256 = typeof entry.sha256 === 'string' ? entry.sha256 : '';
      if (!sheetId || !candidateId || !shift || !/^[a-fA-F0-9]{64}$/.test(sha256)) {
        throw new Error(`Manifest entry ${index + 1} requires sheetId, candidateId, shift and a 64-character sha256`);
      }
      if (seen.has(sheetId)) throw new Error(`Duplicate sheet identity: ${sheetId}`);
      seen.add(sheetId);
      return { sheetId, candidateId, shift, sha256: sha256.toLowerCase() };
    });
  }, [manifestText]);

  const getUploadStatus = useCallback(async (session: string) => {
    if (!hubToken) throw new Error('Enter the synthetic hub/internal token');
    return await api(`/assessment/uploads/${encodeURIComponent(session)}`, hubToken) as JsonRecord;
  }, [hubToken]);

  const submitManifest = async () => {
    const requestId = ++uploadRequest.current;
    setUploadError('');
    setUploadStatus(null);
    setSheetResults({});
    try {
      if (!hubToken) throw new Error('Enter the synthetic hub/internal token');
      if (!sessionId.trim() || !hub.trim()) throw new Error('Session ID and hub are required');
      const manifest = parseManifest();
      setUploadLoading(true);
      await api('/assessment/uploads', hubToken, {
        method: 'POST',
        body: JSON.stringify({ sessionId: sessionId.trim(), hub: hub.trim(), manifest }),
      });
      if (requestId !== uploadRequest.current) return;
      const status = await getUploadStatus(sessionId.trim());
      if (requestId !== uploadRequest.current) return;
      setUploadStatus(status);
    } catch (error) {
      if (requestId === uploadRequest.current) setUploadError(error instanceof Error ? error.message : String(error));
    } finally {
      if (requestId === uploadRequest.current) setUploadLoading(false);
    }
  };

  const refreshUploadStatus = async () => {
    if (!sessionId.trim()) {
      setUploadError('Enter a session ID');
      return;
    }
    setUploadLoading(true);
    setUploadError('');
    try {
      setUploadStatus(await getUploadStatus(sessionId.trim()) as JsonRecord);
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : String(error));
    } finally {
      setUploadLoading(false);
    }
  };

  const uploadSheet = async (entry: UploadEntry, file: File) => {
    setUploadError('');
    setUploadLoading(true);
    setSheetResults(previous => ({ ...previous, [entry.sheetId]: 'Uploading...' }));
    try {
      if (!hubToken) throw new Error('Enter the synthetic hub/internal token');
      if (!sessionId.trim()) throw new Error('Enter a session ID');
      if (file.size > 2 * 1024 * 1024) throw new Error('Image exceeds the 2 MiB limit');
      const digest = await sha256File(file);
      if (digest !== entry.sha256.toLowerCase()) {
        throw new Error(`SHA256 mismatch for ${entry.sheetId}: file ${digest}, manifest ${entry.sha256}`);
      }
      const response = await fetch(`/assessment/uploads/${encodeURIComponent(sessionId.trim())}/${encodeURIComponent(entry.sheetId)}`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${hubToken}`, 'Content-Type': 'application/octet-stream' },
        body: file,
      });
      await readResponse(response);
      setSheetResults(previous => ({ ...previous, [entry.sheetId]: `Uploaded (${digest})` }));
      setUploadStatus(await getUploadStatus(sessionId.trim()) as JsonRecord);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setSheetResults(previous => ({ ...previous, [entry.sheetId]: `Failed: ${message}` }));
      setUploadError(message);
    } finally {
      setUploadLoading(false);
    }
  };

  const missing = array(uploadStatus?.missing).filter(isRecord) as JsonRecord[];

  const [revision, setRevision] = useState('');
  const [deliveryLoading, setDeliveryLoading] = useState(false);
  const [deliveryError, setDeliveryError] = useState('');
  const [delivery, setDelivery] = useState<JsonRecord | null>(null);

  const loadDelivery = async () => {
    if (!adminToken) {
      setDeliveryError('Enter the synthetic admin token');
      return;
    }
    const trimmed = revision.trim();
    if (!/^[1-9]\d*$/.test(trimmed)) {
      setDeliveryError('Enter a positive publication revision');
      return;
    }
    setDeliveryLoading(true);
    setDeliveryError('');
    setDelivery(null);
    try {
      setDelivery(await api(`/delivery/admin/notices/${encodeURIComponent(trimmed)}`, adminToken) as JsonRecord);
    } catch (error) {
      setDeliveryError(error instanceof Error ? error.message : String(error));
    } finally {
      setDeliveryLoading(false);
    }
  };

  const ownerCards = [
    { key: 'admissions', label: 'Admissions', state: 'admissions' },
    { key: 'credentials', label: 'Credentials', state: 'credentials' },
    { key: 'assessment', label: 'Assessment', state: 'assessment' },
    { key: 'serving', label: 'Serving', state: 'serving' },
  ];

  return (
    <main className="staff-hub">
      <header className="sh-header">
        <div>
          <div className="sh-brand">ParikshaHub</div>
          <p>Staff and scanning operations</p>
        </div>
        <div className="sh-token-grid">
          <label>Admin / internal token
            <input type="password" value={adminToken} onChange={event => setAdminToken(event.target.value)} placeholder="Synthetic admin token" autoComplete="off" />
          </label>
          <label>Hub upload token
            <input type="password" value={hubToken} onChange={event => setHubToken(event.target.value)} placeholder="Synthetic internal token" autoComplete="off" />
          </label>
        </div>
      </header>

      <nav className="sh-tabs" aria-label="Staff portal sections">
        <button className={active === 'overview' ? 'active' : ''} onClick={() => setActive('overview')}>Operations overview</button>
        <button className={active === 'upload' ? 'active' : ''} onClick={() => setActive('upload')}>Hub upload</button>
        <button className={active === 'delivery' ? 'active' : ''} onClick={() => setActive('delivery')}>Delivery</button>
      </nav>

      {active === 'overview' && (
        <div className="sh-content">
          <div className="sh-toolbar">
            <div><h1>Operations overview</h1><p>Live owner snapshots and durable job queues</p></div>
            <button className="sh-button" onClick={loadOverview} disabled={overviewLoading || !adminToken}>
              {overviewLoading ? 'Loading...' : 'Load overview'}
            </button>
          </div>
          {overviewError && <div className="sh-error" role="alert">{overviewError}</div>}
          {overviewLoading && <div className="sh-loading" role="status">Loading owner states...</div>}
          {!overviewLoading && !overviewError && Object.keys(overview).length === 0 && (
            <div className="sh-empty sh-empty-large">Enter a synthetic admin token, then load the overview.</div>
          )}
          {!overviewLoading && Object.keys(overview).length > 0 && (
            <>
              <div className="sh-owner-grid">
                {ownerCards.map(owner => {
                  const state = isRecord(overview[owner.state]) ? overview[owner.state] : overview[owner.state];
                  const jobs = isRecord(overview[`${owner.key}-jobs`]) ? overview[`${owner.key}-jobs`] : {};
                  const jobRows = isRecord(jobs) ? array(jobs.jobs).filter(isRecord) as JsonRecord[] : [];
                  const alerts = isRecord(jobs) ? array(jobs.alerts).filter(isRecord) as JsonRecord[] : [];
                  return (
                    <Panel key={owner.key} title={owner.label} onRetry={loadOverview} loading={false}>
                      <div className="sh-stat-row">
                        <div className="sh-stat"><strong>{getRows(state).length}</strong><span>state records</span></div>
                        <div className="sh-stat"><strong>{jobRows.length}</strong><span>jobs</span></div>
                        <div className="sh-stat"><strong>{alerts.length}</strong><span>alerts</span></div>
                      </div>
                      {alerts.length > 0 && <Table columns={[{ key: 'reason', label: 'Alert' }, { key: 'kind', label: 'Kind' }]} rows={alerts} />}
                      {jobRows.length > 0 && <Table columns={[{ key: 'id', label: 'Job' }, { key: 'kind', label: 'Type' }, { key: 'state', label: 'Status' }, { key: 'attempts', label: 'Attempts' }]} rows={jobRows} empty="No jobs" />}
                    </Panel>
                  );
                })}
              </div>
              <Panel title="Assessment detail" onRetry={loadOverview}>
                {isRecord(overview.assessment) ? (
                  <div className="sh-detail-grid">
                    <div><h3>Roster</h3><Table columns={[{ key: 'candidate_id', label: 'Candidate' }, { key: 'shift', label: 'Shift' }]} rows={array(overview.assessment && isRecord(overview.assessment) ? overview.assessment.roster : []).filter(isRecord) as JsonRecord[]} empty="No roster" /></div>
                    <div><h3>Sheets</h3><Table columns={[{ key: 'id', label: 'Sheet' }, { key: 'candidate_id', label: 'Candidate' }, { key: 'state', label: 'State' }]} rows={array(isRecord(overview.assessment) ? overview.assessment.sheets : []).filter(isRecord) as JsonRecord[]} empty="No sheets" /></div>
                    <div><h3>Conflicts</h3><Table columns={[{ key: 'sheet_id', label: 'Sheet' }, { key: 'reason', label: 'Reason' }]} rows={array(isRecord(overview.assessment) ? overview.assessment.conflicts : []).filter(isRecord) as JsonRecord[]} empty="No conflicts" /></div>
                    <div><h3>Workflows</h3><Table columns={[{ key: 'id', label: 'Workflow' }, { key: 'state', label: 'State' }, { key: 'key_version', label: 'Key' }]} rows={array(isRecord(overview.assessment) ? overview.assessment.workflows : []).filter(isRecord) as JsonRecord[]} empty="No workflows" /></div>
                  </div>
                ) : <div className="sh-empty">Assessment state unavailable</div>}
              </Panel>
              <div className="sh-detail-grid sh-detail-bottom">
                <Panel title="Admissions" onRetry={loadOverview}>
                  {isRecord(overview.admissions) ? (
                    <>
                      <h3>Payments</h3><Table columns={[{ key: 'candidate_id', label: 'Candidate' }, { key: 'state', label: 'State' }]} rows={array(overview.admissions.payments).filter(isRecord) as JsonRecord[]} empty="No payments" />
                      <h3>Allocations</h3><Table columns={[{ key: 'candidate_id', label: 'Candidate' }, { key: 'shift', label: 'Shift' }]} rows={array(overview.admissions.allocations).filter(isRecord) as JsonRecord[]} empty="No allocations" />
                    </>
                  ) : <div className="sh-empty">State unavailable</div>}
                </Panel>
                <Panel title="Credentials" onRetry={loadOverview}>
                  <Table columns={[{ key: 'candidate_id', label: 'Candidate' }, { key: 'state', label: 'State' }, { key: 'version', label: 'Version' }]} rows={array(overview.credentials).filter(isRecord) as JsonRecord[]} empty="No credentials" />
                </Panel>
                <Panel title="Publications" onRetry={loadOverview}>
                  <Table columns={[{ key: 'revision', label: 'Revision' }, { key: 'workflow_id', label: 'Workflow' }, { key: 'publish_at', label: 'Publish at' }]} rows={array(overview.publications).filter(isRecord) as JsonRecord[]} empty="No publications" />
                </Panel>
                <Panel title="Serving" onRetry={loadOverview}>
                  {isRecord(overview.serving) ? (
                    <>
                      <h3>Revisions</h3><Table columns={[{ key: 'revision', label: 'Revision' }, { key: 'workflow_id', label: 'Workflow' }, { key: 'count', label: 'Count' }]} rows={array(overview.serving.revisions).filter(isRecord) as JsonRecord[]} empty="No revisions" />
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
              <label>Session ID<input value={sessionId} onChange={event => setSessionId(event.target.value)} placeholder="Board session ID" /></label>
              <label>Hub<input value={hub} onChange={event => setHub(event.target.value)} placeholder="Hub identifier" /></label>
            </div>
            <label className="sh-manifest-label">Manifest JSON
              <textarea value={manifestText} onChange={event => setManifestText(event.target.value)} spellCheck={false} rows={8} />
            </label>
            <div className="sh-actions">
              <button className="sh-button" onClick={submitManifest} disabled={uploadLoading || !hubToken}>Register manifest</button>
              <button className="sh-button sh-button-secondary" onClick={refreshUploadStatus} disabled={uploadLoading || !hubToken}>Check received</button>
            </div>
          </Panel>
          {uploadLoading && <div className="sh-loading" role="status">Working...</div>}
          {uploadError && <div className="sh-error" role="alert">{uploadError}</div>}
          {uploadStatus && (
            <Panel title="Upload status">
              <div className="sh-stat-row">
                <div className="sh-stat"><strong>{text(uploadStatus.received, '0')}</strong><span>received</span></div>
                <div className="sh-stat"><strong>{missing.length}</strong><span>missing</span></div>
              </div>
              {missing.length === 0 ? (
                <div className="sh-success">All manifest sheets have upload receipts.</div>
              ) : (
                <div className="sh-upload-list">
                  {missing.map(entry => {
                    if (!isRecord(entry)) return null;
                    const sheetId = text(entry.sheetId, '');
                    const manifestEntry = parseManifest().find(item => item.sheetId === sheetId);
                    return (
                      <div className="sh-upload-row" key={sheetId}>
                        <div><strong>{sheetId}</strong><span>{text(entry.candidateId)} / shift {text(entry.shift)}</span></div>
                        <input aria-label={`Image for ${sheetId}`} type="file" onChange={event => {
                          const file = event.target.files?.[0];
                          if (file) setMissingFiles(previous => ({ ...previous, [sheetId]: file }));
                        }} />
                        <button className="sh-button sh-button-secondary sh-button-small" disabled={uploadLoading || !missingFiles[sheetId]} onClick={() => manifestEntry && missingFiles[sheetId] && uploadSheet(manifestEntry, missingFiles[sheetId])}>Upload image</button>
                        {sheetResults[sheetId] && <span className="sh-result">{sheetResults[sheetId]}</span>}
                      </div>
                    );
                  })}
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
              <label>Revision<input inputMode="numeric" value={revision} onChange={event => setRevision(event.target.value)} placeholder="1" /></label>
              <button className="sh-button" onClick={loadDelivery} disabled={deliveryLoading || !adminToken}>Inspect revision</button>
            </div>
          </Panel>
          {deliveryLoading && <div className="sh-loading" role="status">Loading delivery evidence...</div>}
          {deliveryError && <div className="sh-error" role="alert">{deliveryError}</div>}
          {delivery && (
            <Panel title={`Revision ${text(delivery.revision)}`} onRetry={loadDelivery}>
              <div className="sh-stat-row">
                <div className="sh-stat"><strong>{text(delivery.expectedCount, '0')}</strong><span>expected</span></div>
                <div className="sh-stat"><strong>{text(delivery.intentCount, '0')}</strong><span>intents</span></div>
                <div className="sh-stat"><strong>{text(delivery.confirmed, '0')}</strong><span>confirmed</span></div>
                <div className="sh-stat"><strong>{text(delivery.missingIntents, '0')}</strong><span>missing intents</span></div>
              </div>
              {delivery.audienceComplete === false && <div className="sh-error">The released audience is incomplete; no released audience may be available.</div>}
              {deliveryError === '' && array(delivery.candidates).length === 0 && <div className="sh-empty">No released audience for this revision</div>}
              <Table
                columns={[
                  { key: 'candidateId', label: 'Candidate' },
                  { key: 'status', label: 'Status' },
                  { key: 'routeReason', label: 'Route' },
                  { key: 'confirmedAt', label: 'Confirmed at' },
                  { key: 'deliveredAt', label: 'Delivered at' },
                ]}
                rows={array(delivery.candidates).filter(isRecord) as JsonRecord[]}
                empty="No candidates"
              />
            </Panel>
          )}
        </div>
      )}
    </main>
  );
}
