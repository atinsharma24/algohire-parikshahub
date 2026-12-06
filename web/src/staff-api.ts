export type JsonRecord = Record<string, unknown>;

export function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export class StaffApiError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
  }
}

export async function api(path: string, token: string, options: RequestInit = {}): Promise<unknown> {
  const headers = new Headers(options.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (typeof options.body === 'string') headers.set('Content-Type', 'application/json');
  const response = await fetch(path, { ...options, headers });
  const raw = await response.text();
  let data: unknown = raw;
  if (raw) {
    try {
      data = JSON.parse(raw);
    } catch {
      // The owner may return a plain-text error.
    }
  }
  if (!response.ok) {
    const detail = isRecord(data) && typeof data.error === 'string' ? data.error : raw;
    throw new StaffApiError(response.status, detail ? `${response.status} ${detail}` : `Request failed (${response.status})`);
  }
  return data;
}

export type UploadEntry = { sheetId: string; candidateId: string; shift: string; sha256: string };
export type UploadStatus = { sessionId: string; received: number; missing: UploadEntry[] };

function uploadEntries(value: unknown, source: string): UploadEntry[] {
  if (!Array.isArray(value) || value.length > 10000) throw new Error(`${source} must be an array of up to 10,000 entries`);
  const seen = new Set<string>();
  return value.map((entry, index) => {
    const label = `${source} entry ${index + 1}`;
    if (!isRecord(entry)) throw new Error(`${label} must be an object`);
    const { sheetId, candidateId, shift, sha256 } = entry;
    if (typeof sheetId !== 'string' || !/^[a-zA-Z0-9-]{1,100}$/.test(sheetId) ||
        typeof candidateId !== 'string' || !candidateId.trim() || typeof shift !== 'string' || !shift.trim() ||
        typeof sha256 !== 'string' || !/^[a-fA-F0-9]{64}$/.test(sha256)) {
      throw new Error(`${label} requires a valid sheetId, candidateId, shift and SHA-256 digest`);
    }
    if (sheetId !== `exam-2026-${candidateId}-${shift}`) {
      throw new Error(`${label} does not match the board sheet identity`);
    }
    if (seen.has(sheetId)) throw new Error(`Duplicate sheet identity: ${sheetId}`);
    seen.add(sheetId);
    return { sheetId, candidateId, shift, sha256: sha256.toLowerCase() };
  });
}

export function parseManifest(draft: string): UploadEntry[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(draft);
  } catch {
    throw new Error('Manifest must be valid JSON');
  }
  const manifest = uploadEntries(parsed, 'Manifest');
  if (!manifest.length) throw new Error('Manifest must contain at least one sheet');
  return manifest;
}

export function uploadPath(session: string): string {
  if (!session || session === '.' || session === '..' || session.length > 100) {
    throw new Error('Enter a valid session ID of up to 100 characters');
  }
  return `/assessment/uploads/${encodeURIComponent(session)}`;
}

export async function readUploadStatus(sessionId: string, token: string, signal: AbortSignal): Promise<UploadStatus> {
  const status = await api(uploadPath(sessionId), token, { signal });
  if (!isRecord(status) || typeof status.received !== 'number' || !Number.isSafeInteger(status.received) || status.received < 0) {
    throw new Error('Invalid upload receipt status');
  }
  return { sessionId, received: status.received, missing: uploadEntries(status.missing, 'Missing sheets') };
}

export async function sha256File(file: File): Promise<string> {
  if (file.size === 0 || file.size > 2 * 1024 * 1024) throw new Error('Image must contain between 1 byte and 2 MiB');
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

export function acceptedRecipients(report: JsonRecord): number | undefined {
  const cutoff = typeof report.cutoff === 'string' ? Date.parse(report.cutoff) : NaN;
  if (!Array.isArray(report.candidates) || !Number.isFinite(cutoff)) return undefined;
  let accepted = 0;
  for (const candidate of report.candidates) {
    if (!isRecord(candidate) || !Array.isArray(candidate.operations)) return undefined;
    let hasAcceptance = false;
    for (const operation of candidate.operations) {
      if (!isRecord(operation)) return undefined;
      if (operation.acceptedAt === null) continue;
      const at = typeof operation.acceptedAt === 'string' ? Date.parse(operation.acceptedAt) : NaN;
      if (!Number.isFinite(at)) return undefined;
      if (at <= cutoff) hasAcceptance = true;
    }
    if (hasAcceptance) accepted++;
  }
  return accepted;
}
