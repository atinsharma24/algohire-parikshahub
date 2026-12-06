import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';

export const DEMO_TOKENS = Array.from({ length: 12 }, (_, idx) => `demo-token-${idx + 1}`);
export const MAX_PHOTO_BYTES = 200 * 1024;
export const MAX_PHOTO_DIMENSION = 512;
export const CARD_POLL_INTERVAL_MS = 2000;
export const MAX_CARD_POLLS = 15;

export type FetchLike = typeof fetch;

export type PaymentState = 'pending' | 'paid' | 'review' | 'waived';

export interface PaymentResponse {
  state: PaymentState;
  provider_key?: string;
}

export type CardStatusResult =
  | { kind: 'ready'; id: string; version: number }
  | { kind: 'replacement-queued'; id: string; version: number }
  | { kind: 'awaiting-allocation' }
  | { kind: 'queued' }
  | { kind: 'reissuing'; version: number };

export type CardDownloadOutcome =
  | { outcome: 'pdf'; blob: Blob; contentType: string }
  | { outcome: 'pending'; status: CardStatusResult }
  | { outcome: 'conflict'; message: string }
  | { outcome: 'invalid-content-type'; contentType: string };

export interface PhotoReissueReceipt {
  cardId: string;
  version: number;
}

export type PhotoUploadOutcome =
  | { ok: true; status: 202; receipt: PhotoReissueReceipt }
  | { ok: false; status: number; message: string; retryableWithSameKey: boolean };

export type QuestionOutcome = 'correct' | 'wrong' | 'blank' | 'dropped';

export interface CandidateResult {
  candidateId: string;
  revision: number;
  previousRevision: number | null;
  reason: string;
  publishAt: string;
  keyVersion: number;
  normalisationDigest: string;
  normalised: number;
  rank: number;
  quarters: number;
  wrong: number;
  outcomes: QuestionOutcome[];
  sheetId: string;
  imageDigest: string;
  answerVersion: number;
  scorerVersion: string;
  shift: string;
}

export type ServingResultOutcome =
  | { status: 'unpublished'; candidateId: string }
  | { status: 'published'; result: CandidateResult };

export interface RevisionsResponse {
  candidateId: string;
  revisions: CandidateResult[];
}

export interface PngInspection {
  isPng: boolean;
  nonInterlaced: boolean;
  width: number | null;
  height: number | null;
  byteLength: number;
  warnings: string[];
}

export class ApiRequestError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly traceId?: string
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

export function isAbortError(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (error instanceof DOMException && error.name === 'AbortError') return true;
  if (error instanceof Error && error.name === 'AbortError') return true;
  return false;
}

const PHOTO_CRYPTO_ERROR =
  'Secure browser crypto is unavailable. Open the portal on HTTPS or http://localhost in a current browser, then select the photo again.';

export function generateUuid(): string {
  if (typeof globalThis.crypto?.randomUUID !== 'function') throw new Error(PHOTO_CRYPTO_ERROR);
  return globalThis.crypto.randomUUID();
}

export function resolvePhotoIdempotencyKey(
  previousFingerprint: string | null,
  previousKey: string | null,
  nextFingerprint: string,
  uuidFactory: () => string = generateUuid
): string {
  if (previousFingerprint !== null && previousKey !== null && previousFingerprint === nextFingerprint) {
    return previousKey;
  }
  return uuidFactory();
}

export async function computeFileFingerprint(bytes: Uint8Array): Promise<string> {
  if (typeof globalThis.crypto?.subtle?.digest !== 'function') throw new Error(PHOTO_CRYPTO_ERROR);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new Uint8Array(bytes));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export function inspectPngBytes(bytes: Uint8Array): PngInspection {
  const warnings: string[] = [];
  if (bytes.byteLength > MAX_PHOTO_BYTES) {
    warnings.push(
      `File is ${(bytes.byteLength / 1024).toFixed(1)} KiB (${bytes.byteLength} bytes), exceeding the 200 KiB (${MAX_PHOTO_BYTES} bytes) limit.`
    );
  }
  if (bytes.byteLength < 33) {
    warnings.push('File is too short to be a valid PNG image.');
    return {
      isPng: false,
      nonInterlaced: false,
      width: null,
      height: null,
      byteLength: bytes.byteLength,
      warnings,
    };
  }
  const hasSignature = PNG_SIGNATURE.every((expected, idx) => bytes[idx] === expected);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ihdrLen = view.getUint32(8, false);
  const isIhdr =
    bytes[12] === 0x49 && bytes[13] === 0x48 && bytes[14] === 0x44 && bytes[15] === 0x52;

  if (!hasSignature || ihdrLen !== 13 || !isIhdr) {
    warnings.push('File does not start with a valid PNG IHDR header.');
    return {
      isPng: false,
      nonInterlaced: false,
      width: null,
      height: null,
      byteLength: bytes.byteLength,
      warnings,
    };
  }

  const width = view.getUint32(16, false);
  const height = view.getUint32(20, false);
  const nonInterlaced = bytes[28] === 0;

  if (width < 1 || height < 1 || width > MAX_PHOTO_DIMENSION || height > MAX_PHOTO_DIMENSION) {
    warnings.push(
      `Image dimensions are ${width}x${height} px; maximum allowed is ${MAX_PHOTO_DIMENSION}x${MAX_PHOTO_DIMENSION} px.`
    );
  }
  if (!nonInterlaced) {
    warnings.push('Interlaced PNGs are not accepted; export as non-interlaced PNG.');
  }

  return {
    isPng: true,
    nonInterlaced,
    width,
    height,
    byteLength: bytes.byteLength,
    warnings,
  };
}

function cleanErrorString(raw: string): string {
  return raw.replace(/^(?:HttpError|Error):\s*/i, '').trim();
}

async function readErrorPayload(response: Response): Promise<{ message: string; traceId?: string }> {
  const fallback = response.statusText || `HTTP ${response.status}`;
  try {
    const contentType = response.headers.get('content-type') || '';
    if (contentType.toLowerCase().includes('application/json')) {
      const data = (await response.json()) as { error?: unknown; message?: unknown; traceId?: unknown };
      const rawMsg =
        typeof data.error === 'string'
          ? data.error
          : typeof data.message === 'string'
            ? data.message
            : fallback;
      const traceId = typeof data.traceId === 'string' ? data.traceId : undefined;
      return { message: cleanErrorString(rawMsg) || fallback, traceId };
    }
    const text = (await response.text()).trim();
    return { message: text ? cleanErrorString(text) : fallback };
  } catch {
    return { message: fallback };
  }
}

export function formatPhotoErrorMessage(status: number, serverMessage: string): string {
  switch (status) {
    case 401:
      return `401 Unauthorized: ${serverMessage || 'Invalid synthetic candidate token.'}`;
    case 400:
      return `400 Invalid photo or request: ${
        serverMessage || 'Provide a valid UUID Idempotency-Key and a non-interlaced PNG up to 512x512 px.'
      }`;
    case 409:
      return `409 Conflict: ${
        serverMessage || 'A current seat assignment is required or this Idempotency-Key is bound to another request.'
      }`;
    case 413:
      return `413 Payload Too Large: ${serverMessage || 'Photo exceeds the 200 KiB limit.'}`;
    case 415:
      return `415 Unsupported Media Type: ${serverMessage || 'Content-Type must be image/png.'}`;
    case 503:
      return `503 Photo Storage Unavailable: ${
        serverMessage || 'Photo storage timed out. Retry upload with the same Idempotency-Key.'
      }`;
    default:
      return `${status} Error: ${serverMessage || 'Unexpected server error.'}`;
  }
}

export async function fetchCandidateIdentity(
  token: string,
  signal?: AbortSignal,
  fetchFn: FetchLike = fetch
): Promise<{ id: string }> {
  const response = await fetchFn('/admissions/me', {
    method: 'GET',
    headers: { authorization: `Bearer ${token}` },
    signal,
  });
  if (!response.ok) {
    const payload = await readErrorPayload(response);
    throw new ApiRequestError(response.status, payload.message, payload.traceId);
  }
  const data = (await response.json()) as { id?: unknown };
  if (typeof data.id !== 'string' || !data.id) {
    throw new ApiRequestError(response.status, 'Invalid identity payload from /admissions/me');
  }
  return { id: data.id };
}

export async function submitExamPayment(
  token: string,
  signal?: AbortSignal,
  fetchFn: FetchLike = fetch
): Promise<PaymentResponse> {
  const response = await fetchFn('/admissions/payments', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({}),
    signal,
  });
  if (!response.ok) {
    const payload = await readErrorPayload(response);
    throw new ApiRequestError(response.status, payload.message, payload.traceId);
  }
  const data = (await response.json()) as { state?: unknown; provider_key?: unknown };
  if (
    data.state !== 'pending' &&
    data.state !== 'paid' &&
    data.state !== 'review' &&
    data.state !== 'waived'
  ) {
    throw new ApiRequestError(response.status, 'Unexpected payment state from /admissions/payments');
  }
  return {
    state: data.state,
    provider_key: typeof data.provider_key === 'string' ? data.provider_key : undefined,
  };
}

function parseCardStatusJson(data: unknown): CardStatusResult {
  const obj = (data ?? {}) as { state?: unknown; id?: unknown; version?: unknown };
  if ((obj.state === 'ready' || obj.state === 'replacement-queued') && typeof obj.id === 'string' && typeof obj.version === 'number') {
    return { kind: obj.state, id: obj.id, version: obj.version };
  }
  if (obj.state === 'awaiting-allocation') {
    return { kind: 'awaiting-allocation' };
  }
  if (obj.state === 'queued') {
    return { kind: 'queued' };
  }
  if (obj.state === 'reissuing' && typeof obj.version === 'number') {
    return { kind: 'reissuing', version: obj.version };
  }
  throw new Error('Unexpected card status payload');
}

export async function fetchCardStatus(
  token: string,
  signal?: AbortSignal,
  fetchFn: FetchLike = fetch
): Promise<CardStatusResult> {
  const response = await fetchFn('/credentials/card', {
    method: 'GET',
    headers: { authorization: `Bearer ${token}` },
    cache: 'no-store',
    signal,
  });
  if (response.status === 200 || response.status === 202) {
    const data = await response.json();
    return parseCardStatusJson(data);
  }
  const payload = await readErrorPayload(response);
  throw new ApiRequestError(response.status, payload.message, payload.traceId);
}

export async function downloadCardPdf(
  token: string,
  signal?: AbortSignal,
  fetchFn: FetchLike = fetch
): Promise<CardDownloadOutcome> {
  const response = await fetchFn('/credentials/card?download=true', {
    method: 'GET',
    headers: { authorization: `Bearer ${token}` },
    signal,
  });
  if (response.status === 200) {
    const contentType = response.headers.get('content-type') || '';
    if (!contentType.toLowerCase().includes('application/pdf')) {
      return { outcome: 'invalid-content-type', contentType: contentType || 'unknown' };
    }
    const blob = await response.blob();
    return { outcome: 'pdf', blob, contentType };
  }
  if (response.status === 202) {
    const data = await response.json();
    return { outcome: 'pending', status: parseCardStatusJson(data) };
  }
  if (response.status === 409) {
    const payload = await readErrorPayload(response);
    return {
      outcome: 'conflict',
      message: payload.message || 'Card changed during download; refresh and retry.',
    };
  }
  const payload = await readErrorPayload(response);
  throw new ApiRequestError(response.status, payload.message, payload.traceId);
}

export async function uploadCandidatePhoto(
  token: string,
  fileBytes: Uint8Array,
  contentType: string,
  idempotencyKey: string,
  signal?: AbortSignal,
  fetchFn: FetchLike = fetch
): Promise<PhotoUploadOutcome> {
  const bodyBytes = new Uint8Array(fileBytes.byteLength);
  bodyBytes.set(fileBytes);
  const response = await fetchFn('/credentials/photo', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': contentType,
      'idempotency-key': idempotencyKey,
    },
    body: bodyBytes,
    signal,
  });
  if (response.status === 202) {
    const data = (await response.json()) as { cardId?: unknown; version?: unknown };
    if (typeof data.cardId !== 'string' || !data.cardId || typeof data.version !== 'number' ||
        !Number.isSafeInteger(data.version) || data.version < 1) {
      throw new ApiRequestError(202, 'Invalid reissue receipt from /credentials/photo');
    }
    return { ok: true, status: 202, receipt: { cardId: data.cardId, version: data.version } };
  }
  const payload = await readErrorPayload(response);
  return {
    ok: false,
    status: response.status,
    message: formatPhotoErrorMessage(response.status, payload.message),
    // Only the documented rejections settle the request. A gateway or server
    // failure can arrive after the owner has committed the reissue.
    retryableWithSameKey: ![400, 401, 409, 413, 415].includes(response.status),
  };
}

export async function fetchCandidateResult(
  token: string,
  signal?: AbortSignal,
  fetchFn: FetchLike = fetch
): Promise<ServingResultOutcome> {
  const response = await fetchFn('/serving/result', {
    method: 'GET',
    headers: { authorization: `Bearer ${token}` },
    signal,
  });
  if (response.status === 202) {
    const data = (await response.json()) as { candidateId?: unknown; status?: unknown };
    return {
      status: 'unpublished',
      candidateId: typeof data.candidateId === 'string' ? data.candidateId : '',
    };
  }
  if (response.status === 200) {
    const result = (await response.json()) as CandidateResult;
    return { status: 'published', result };
  }
  const payload = await readErrorPayload(response);
  throw new ApiRequestError(response.status, payload.message, payload.traceId);
}

export async function fetchCandidateRevisions(
  token: string,
  signal?: AbortSignal,
  fetchFn: FetchLike = fetch
): Promise<RevisionsResponse> {
  const response = await fetchFn('/serving/result/revisions', {
    method: 'GET',
    headers: { authorization: `Bearer ${token}` },
    signal,
  });
  if (!response.ok) {
    const payload = await readErrorPayload(response);
    throw new ApiRequestError(response.status, payload.message, payload.traceId);
  }
  const data = (await response.json()) as { candidateId?: unknown; revisions?: unknown };
  return {
    candidateId: typeof data.candidateId === 'string' ? data.candidateId : '',
    revisions: Array.isArray(data.revisions) ? (data.revisions as CandidateResult[]) : [],
  };
}

export async function checkPublicQr(
  cardId: string,
  signal?: AbortSignal,
  fetchFn: FetchLike = fetch
): Promise<{ valid: boolean }> {
  const trimmed = cardId.trim();
  const response = await fetchFn(`/credentials/qr/${encodeURIComponent(trimmed)}`, {
    method: 'GET',
    signal,
  });
  if (!response.ok) {
    const payload = await readErrorPayload(response);
    throw new ApiRequestError(response.status, payload.message, payload.traceId);
  }
  const data = (await response.json()) as { valid?: unknown };
  return { valid: data.valid === true };
}

function shouldAutoPollCard(card: CardStatusResult | null): boolean {
  if (!card) return false;
  return card.kind === 'queued' || card.kind === 'reissuing' || card.kind === 'replacement-queued';
}

function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    timeZoneName: 'short',
  });
}

function summarizeOutcomes(outcomes: QuestionOutcome[]) {
  const counts = { correct: 0, wrong: 0, blank: 0, dropped: 0 };
  for (const outcome of outcomes) {
    counts[outcome] += 1;
  }
  return counts;
}

function triggerBrowserDownload(blob: Blob, filename: string) {
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

interface StagedPhoto {
  name: string;
  contentType: string;
  bytes: Uint8Array;
  fingerprint: string;
  inspection: PngInspection;
  selection: number;
}

export interface PendingPhotoUpload {
  photo: StagedPhoto;
  key: string;
}

export default function CandidatePortal({ pendingPhotos }: { pendingPhotos: Map<string, PendingPhotoUpload> }) {
  // Token exists strictly in memory; never persisted to web storage or URLs.
  const [token, setToken] = useState('demo-token-1');
  const pendingPhoto = pendingPhotos.get(token);

  const sessionAbortRef = useRef<AbortController | null>(null);
  const cardReadRef = useRef<{ controller: AbortController; fromPoll: boolean } | null>(null);
  const downloadRef = useRef<{ controller: AbortController; cardId: string } | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const photoSelectionRef = useRef(pendingPhoto?.photo.selection ?? 0);
  const photoRetryRef = useRef<{ fingerprint: string; key: string } | null>(
    pendingPhoto ? { fingerprint: pendingPhoto.photo.fingerprint, key: pendingPhoto.key } : null
  );
  const photoUploadRef = useRef<AbortSignal | null>(null);

  // Identity state
  const [identityLoading, setIdentityLoading] = useState(true);
  const [candidateId, setCandidateId] = useState<string | null>(null);
  const [identityError, setIdentityError] = useState<string | null>(null);

  // Payment state (never invented from a fake GET; only set via deliberate POST)
  const [paymentLoading, setPaymentLoading] = useState(false);
  const [paymentData, setPaymentData] = useState<PaymentResponse | null>(null);
  const [paymentError, setPaymentError] = useState<string | null>(null);

  // Admit card state & download state
  const [cardLoading, setCardLoading] = useState(false);
  const [cardData, setCardData] = useState<CardStatusResult | null>(null);
  const [cardError, setCardError] = useState<string | null>(null);
  const [cardPolling, setCardPolling] = useState(false);
  const [cardPollCount, setCardPollCount] = useState(0);
  const [downloadLoading, setDownloadLoading] = useState(false);
  const [downloadNotice, setDownloadNotice] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  // Photo upload state
  const [stagedPhoto, setStagedPhoto] = useState<StagedPhoto | null>(pendingPhoto?.photo ?? null);
  const [photoIdempotencyKey, setPhotoIdempotencyKey] = useState<string | null>(pendingPhoto?.key ?? null);
  const [photoUploading, setPhotoUploading] = useState(false);
  const [photoUnresolved, setPhotoUnresolved] = useState(Boolean(pendingPhoto));
  const [photoReceipt, setPhotoReceipt] = useState<PhotoReissueReceipt | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [photoErrorStatus, setPhotoErrorStatus] = useState<number | null>(null);

  // Serving results & revisions state
  const [resultsLoading, setResultsLoading] = useState(false);
  const [resultOutcome, setResultOutcome] = useState<ServingResultOutcome | null>(null);
  const [revisions, setRevisions] = useState<CandidateResult[]>([]);
  const [resultsError, setResultsError] = useState<string | null>(null);

  // Public QR check state (independent, no personal details)
  const [qrInput, setQrInput] = useState('');
  const [qrLoading, setQrLoading] = useState(false);
  const [qrResult, setQrResult] = useState<{ checkedId: string; valid: boolean } | null>(null);
  const [qrError, setQrError] = useState<string | null>(null);
  const qrAbortRef = useRef<AbortController | null>(null);

  const clearPollTimer = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  function stopCardPolling() {
    clearPollTimer();
    if (cardReadRef.current?.fromPoll) cardReadRef.current.controller.abort();
    setCardPolling(false);
  }

  const cancelDownload = useCallback(() => {
    downloadRef.current?.controller.abort();
    downloadRef.current = null;
    setDownloadLoading(false);
  }, []);

  const loadIdentity = useCallback(
    async (activeToken: string, signal: AbortSignal) => {
      setIdentityLoading(true);
      setIdentityError(null);
      try {
        const res = await fetchCandidateIdentity(activeToken, signal);
        if (signal.aborted) return;
        setCandidateId(res.id);
      } catch (err) {
        if (isAbortError(err, signal)) return;
        const msg = err instanceof ApiRequestError ? `${err.status}: ${err.message}` : String(err);
        setCandidateId(null);
        setIdentityError(msg);
      } finally {
        if (!signal.aborted) {
          setIdentityLoading(false);
        }
      }
    },
    []
  );

  const loadCardStatus = useCallback(
    async function readCard(activeToken: string, session: AbortSignal, pollCount = 0) {
      if (session.aborted || pendingPhotos.has(activeToken)) return;

      clearPollTimer();
      cardReadRef.current?.controller.abort();
      const controller = new AbortController();
      const { signal } = controller;
      const fromPoll = pollCount > 0;
      cardReadRef.current = { controller, fromPoll };
      if (!fromPoll) {
        setCardPolling(false);
        setCardPollCount(0);
        setCardLoading(true);
      }
      setCardError(null);
      try {
        const next = await fetchCardStatus(activeToken, signal);
        if (session.aborted || signal.aborted) return;
        const nextId = 'id' in next ? next.id : null;
        if (downloadRef.current && downloadRef.current.cardId !== nextId) cancelDownload();
        setCardData(next);
        setCardPollCount(pollCount);

        // Only the latest successful read may schedule another poll.
        const keepPolling = shouldAutoPollCard(next) && pollCount < MAX_CARD_POLLS;
        setCardPolling(keepPolling);
        if (keepPolling) {
          pollTimerRef.current = window.setTimeout(() => {
            void readCard(activeToken, session, pollCount + 1);
          }, CARD_POLL_INTERVAL_MS);
        }
      } catch (err) {
        if (session.aborted || isAbortError(err, signal)) return;
        const msg = err instanceof ApiRequestError ? `${err.status}: ${err.message}` : String(err);
        setCardError(msg);
        setCardPolling(false);
      } finally {
        if (cardReadRef.current?.controller === controller) {
          cardReadRef.current = null;
          if (!session.aborted && !signal.aborted && !fromPoll) setCardLoading(false);
        }
      }
    },
    [cancelDownload, clearPollTimer, pendingPhotos]
  );

  const loadResults = useCallback(
    async (activeToken: string, signal: AbortSignal) => {
      setResultsLoading(true);
      setResultsError(null);
      try {
        const [current, history] = await Promise.all([
          fetchCandidateResult(activeToken, signal),
          fetchCandidateRevisions(activeToken, signal),
        ]);
        if (signal.aborted) return;
        setResultOutcome(current);
        setRevisions(history.revisions);
      } catch (err) {
        if (isAbortError(err, signal)) return;
        const msg = err instanceof ApiRequestError ? `${err.status}: ${err.message}` : String(err);
        setResultsError(msg);
      } finally {
        if (!signal.aborted) {
          setResultsLoading(false);
        }
      }
    },
    []
  );

  // Start requests only after the selector has cleared the previous session.
  useEffect(() => {
    const controller = new AbortController();
    sessionAbortRef.current = controller;
    void loadIdentity(token, controller.signal);
    void loadCardStatus(token, controller.signal);
    void loadResults(token, controller.signal);

    return () => {
      controller.abort();
      cardReadRef.current?.controller.abort();
      downloadRef.current?.controller.abort();
      clearPollTimer();
    };
  }, [token, loadIdentity, loadCardStatus, loadResults, clearPollTimer]);

  // Cleanup QR request on unmount
  useEffect(() => {
    return () => {
      qrAbortRef.current?.abort();
    };
  }, []);

  function handleCandidateChange(event: ChangeEvent<HTMLSelectElement>) {
    const nextToken = event.target.value;
    if (nextToken === token) return;

    sessionAbortRef.current?.abort();
    cardReadRef.current?.controller.abort();
    stopCardPolling();
    cancelDownload();
    qrAbortRef.current?.abort();
    qrAbortRef.current = null;
    setQrInput('');
    setQrResult(null);
    setQrError(null);
    setQrLoading(false);

    const pending = pendingPhotos.get(nextToken);
    photoSelectionRef.current = pending?.photo.selection ?? 0;
    photoRetryRef.current = pending ? { fingerprint: pending.photo.fingerprint, key: pending.key } : null;
    photoUploadRef.current = null;

    setIdentityLoading(true);
    setCandidateId(null);
    setIdentityError(null);

    setPaymentLoading(false);
    setPaymentData(null);
    setPaymentError(null);

    setCardLoading(!pending);
    setCardData(null);
    setCardError(null);
    setCardPollCount(0);
    setDownloadNotice(null);
    setDownloadError(null);

    setStagedPhoto(pending?.photo ?? null);
    setPhotoIdempotencyKey(pending?.key ?? null);
    setPhotoUploading(false);
    setPhotoUnresolved(Boolean(pending));
    setPhotoReceipt(null);
    setPhotoError(null);
    setPhotoErrorStatus(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }

    setResultsLoading(true);
    setResultOutcome(null);
    setRevisions([]);
    setResultsError(null);

    setToken(nextToken);
  }

  async function handlePayOrRetry() {
    const signal = sessionAbortRef.current?.signal;
    if (!signal || signal.aborted) return;

    setPaymentLoading(true);
    setPaymentError(null);
    try {
      const response = await submitExamPayment(token, signal);
      if (signal.aborted) return;
      setPaymentData(response);
    } catch (err) {
      if (isAbortError(err, signal)) return;
      const msg = err instanceof ApiRequestError ? `${err.status}: ${err.message}` : String(err);
      setPaymentError(msg);
    } finally {
      if (!signal.aborted) {
        setPaymentLoading(false);
      }
    }
  }

  function handleRefreshCard() {
    const signal = sessionAbortRef.current?.signal;
    if (signal) void loadCardStatus(token, signal);
  }

  async function handleDownloadCard() {
    const session = sessionAbortRef.current?.signal;
    if (!session || session.aborted || pendingPhotos.has(token) || downloadRef.current) return;
    if (!cardData || !('id' in cardData)) return;
    const controller = new AbortController();
    const { signal } = controller;
    downloadRef.current = { controller, cardId: cardData.id };

    setDownloadLoading(true);
    setDownloadError(null);
    setDownloadNotice(null);

    try {
      const outcome = await downloadCardPdf(token, signal);
      if (session.aborted || signal.aborted) return;

      if (outcome.outcome === 'pdf') {
        // The PDF response does not identify its version.
        const filename = `admit-card-${candidateId ?? 'candidate'}.pdf`;
        triggerBrowserDownload(outcome.blob, filename);
        setDownloadNotice(`Saved ${filename} (${(outcome.blob.size / 1024).toFixed(1)} KiB).`);
        return;
      }

      if (outcome.outcome === 'pending') {
        setDownloadError('The download returned no PDF. Checking the current card status.');
        void loadCardStatus(token, session);
        return;
      }

      if (outcome.outcome === 'conflict') {
        setDownloadError(`409 Conflict: ${outcome.message} Refreshing card status...`);
        void loadCardStatus(token, session);
        return;
      }

      setDownloadError(`Expected application/pdf response, received ${outcome.contentType}.`);
    } catch (err) {
      if (session.aborted || isAbortError(err, signal)) return;
      const msg = err instanceof ApiRequestError ? `${err.status}: ${err.message}` : String(err);
      setDownloadError(msg);
    } finally {
      if (downloadRef.current?.controller === controller) {
        downloadRef.current = null;
        if (!session.aborted) setDownloadLoading(false);
      }
    }
  }

  async function handlePhotoSelected(event: ChangeEvent<HTMLInputElement>) {
    const session = sessionAbortRef.current?.signal;
    if (!session || session.aborted || pendingPhotos.has(token)) return;
    const file = event.target.files?.[0];
    const selection = ++photoSelectionRef.current;
    const isCurrent = () => !session.aborted && photoSelectionRef.current === selection;
    setStagedPhoto(null);
    setPhotoIdempotencyKey(null);
    setPhotoError(null);
    setPhotoErrorStatus(null);
    setPhotoReceipt(null);
    if (!file) return;

    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (!isCurrent()) return;
      const fingerprint = await computeFileFingerprint(bytes);
      if (!isCurrent()) return;

      const previous = photoRetryRef.current;
      const key = resolvePhotoIdempotencyKey(previous?.fingerprint ?? null, previous?.key ?? null, fingerprint);
      photoRetryRef.current = { fingerprint, key };
      setStagedPhoto({
        name: file.name,
        contentType: file.type || 'image/png',
        bytes,
        fingerprint,
        inspection: inspectPngBytes(bytes),
        selection,
      });
      setPhotoIdempotencyKey(key);
    } catch (err) {
      if (!isCurrent()) return;
      event.target.value = '';
      setPhotoError(err instanceof Error ? err.message : 'Could not read the photo. Select the PNG again.');
    }
  }

  function handleNewPhotoKey() {
    if (!stagedPhoto || stagedPhoto.selection !== photoSelectionRef.current || pendingPhotos.has(token)) return;
    try {
      const key = generateUuid();
      photoRetryRef.current = { fingerprint: stagedPhoto.fingerprint, key };
      setPhotoIdempotencyKey(key);
      setPhotoError(null);
      setPhotoErrorStatus(null);
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : PHOTO_CRYPTO_ERROR);
    }
  }

  async function handlePhotoUpload(event?: FormEvent) {
    if (event) event.preventDefault();
    if (!stagedPhoto || !photoIdempotencyKey) return;
    if (stagedPhoto.selection !== photoSelectionRef.current) return;

    const signal = sessionAbortRef.current?.signal;
    if (!signal || signal.aborted || photoUploadRef.current === signal) return;

    // Reissue can take effect before the POST response reaches this browser.
    pendingPhotos.set(token, { photo: stagedPhoto, key: photoIdempotencyKey });
    photoUploadRef.current = signal;
    cardReadRef.current?.controller.abort();
    stopCardPolling();
    cancelDownload();
    setDownloadNotice(null);
    setDownloadError(null);
    setCardData(null);
    setCardError(null);
    setCardLoading(true);
    setPhotoUploading(true);
    setPhotoError(null);
    setPhotoErrorStatus(null);
    setPhotoReceipt(null);

    try {
      const outcome = await uploadCandidatePhoto(
        token,
        stagedPhoto.bytes,
        stagedPhoto.contentType,
        photoIdempotencyKey,
        signal
      );
      if (signal.aborted) return;

      if (outcome.ok || !outcome.retryableWithSameKey) pendingPhotos.delete(token);
      if (outcome.ok) {
        setPhotoReceipt(outcome.receipt);
      } else {
        setPhotoError(outcome.message);
        setPhotoErrorStatus(outcome.status);
      }
    } catch (err) {
      if (signal.aborted) return;
      setPhotoError(err instanceof Error ? err.message : String(err));
      setPhotoErrorStatus(null);
    } finally {
      if (!signal.aborted) {
        photoUploadRef.current = null;
        setPhotoUploading(false);
        const unresolved = pendingPhotos.has(token);
        setPhotoUnresolved(unresolved);
        if (unresolved) {
          setCardLoading(false);
        } else {
          // A 202 can be a duplicate or historical receipt. Read the current card.
          void loadCardStatus(token, signal);
        }
      }
    }
  }

  async function handleQrSubmit(event: FormEvent) {
    event.preventDefault();
    const trimmed = qrInput.trim();
    if (!trimmed) {
      setQrError('Enter a card UUID to verify.');
      setQrResult(null);
      return;
    }
    qrAbortRef.current?.abort();
    const controller = new AbortController();
    qrAbortRef.current = controller;

    setQrLoading(true);
    setQrError(null);
    try {
      const result = await checkPublicQr(trimmed, controller.signal);
      if (controller.signal.aborted) return;
      setQrResult({ checkedId: trimmed, valid: result.valid });
    } catch (err) {
      if (isAbortError(err, controller.signal)) return;
      const msg = err instanceof ApiRequestError ? `${err.status}: ${err.message}` : String(err);
      setQrResult(null);
      setQrError(msg);
    } finally {
      if (!controller.signal.aborted) {
        setQrLoading(false);
      }
    }
  }

  const activeCardId = cardData && 'id' in cardData ? cardData.id : null;
  const activeCardVersion = cardData && 'version' in cardData ? cardData.version : null;
  const canDownloadCard =
    !photoUnresolved && !photoUploading && cardData !== null &&
    (cardData.kind === 'ready' || cardData.kind === 'replacement-queued');

  return (
    <div className="cp-shell">
      <header className="cp-header">
        <div className="cp-header-inner">
          <div className="cp-brand">
            <span className="cp-role-pill">Candidate Portal</span>
            <h1 className="cp-title">ParikshaHub Exam Portal</h1>
            <p className="cp-subtitle">
              Demo candidate workspace for exam fee payment, admit card download, photo reissue,
              results, and public QR verification.
            </p>
          </div>

          <div className="cp-token-panel">
            <label className="cp-label" htmlFor="candidate-token-select">
              Candidate token
            </label>
            <div className="cp-token-row">
              <select
                id="candidate-token-select"
                className="cp-select"
                value={token}
                onChange={handleCandidateChange}
              >
                {DEMO_TOKENS.map((demoToken) => (
                  <option key={demoToken} value={demoToken}>
                    {demoToken}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="cp-btn cp-btn-secondary"
                onClick={() => {
                  const signal = sessionAbortRef.current?.signal;
                  if (signal && !signal.aborted) {
                    void loadIdentity(token, signal);
                  }
                }}
                disabled={identityLoading}
              >
                {identityLoading ? 'Checking...' : 'Verify ID'}
              </button>
            </div>
            <div className="cp-identity-status" aria-live="polite">
              {identityLoading && <span className="cp-muted">Verifying candidate identity...</span>}
              {!identityLoading && candidateId && (
                <span>
                  Authenticated as <strong>{candidateId}</strong> (in-memory token only)
                </span>
              )}
              {!identityLoading && identityError && (
                <span className="cp-text-danger">Identity error: {identityError}</span>
              )}
            </div>
          </div>
        </div>

        <nav className="cp-nav" aria-label="Candidate portal sections">
          <a className="cp-nav-link" href="#section-payment">
            Exam Fee
          </a>
          <a className="cp-nav-link" href="#section-card">
            Admit Card
          </a>
          <a className="cp-nav-link" href="#section-photo">
            Photo Reissue
          </a>
          <a className="cp-nav-link" href="#section-results">
            Results &amp; Revisions
          </a>
          <a className="cp-nav-link" href="#section-qr">
            Public QR Check
          </a>
        </nav>
      </header>

      <main className="cp-main">
        <div className="cp-grid">
          {/* Section 1: Fee Payment */}
          <section id="section-payment" className="cp-card" aria-labelledby="heading-payment">
            <div className="cp-card-header">
              <div>
                <h2 id="heading-payment" className="cp-card-title">
                  Exam Fee Payment
                </h2>
                <p className="cp-card-desc">
                  Submits or retries the candidate&apos;s exam fee obligation via{' '}
                  <code>POST /admissions/payments</code>.
                </p>
              </div>
              {paymentData && (
                <span className={`cp-badge cp-badge-${paymentData.state}`}>
                  {paymentData.state}
                </span>
              )}
            </div>

            <div className="cp-card-body" aria-live="polite">
              {!paymentData && !paymentError && !paymentLoading && (
                <div className="cp-empty">
                  No payment submission has been sent in this session. Click{' '}
                  <strong>Pay / Retry Exam Fee</strong> to submit or re-check your fee obligation.
                </div>
              )}

              {paymentLoading && <p className="cp-loading">Submitting fee payment request...</p>}

              {paymentError && (
                <div className="cp-alert cp-alert-danger" role="alert">
                  Payment request failed ({paymentError}).
                </div>
              )}

              {paymentData && (
                <dl className="cp-kv">
                  <div className="cp-kv-item">
                    <dt>Payment status</dt>
                    <dd>
                      <strong className="cp-capitalize">{paymentData.state}</strong>
                    </dd>
                  </div>
                  {paymentData.provider_key && (
                    <div className="cp-kv-item">
                      <dt>Provider key</dt>
                      <dd>
                        <code>{paymentData.provider_key}</code>
                      </dd>
                    </div>
                  )}
                  <div className="cp-kv-item cp-kv-full">
                    <dt>Guidance</dt>
                    <dd>
                      {paymentData.state === 'paid' &&
                        'Exam fee is confirmed. Eligible for seat allocation.'}
                      {paymentData.state === 'waived' &&
                        'Exam fee is waived for this candidate.'}
                      {paymentData.state === 'pending' &&
                        'Charge is pending provider confirmation. You may retry payment to re-check status.'}
                      {paymentData.state === 'review' &&
                        'Payment entered manual review due to a provider conflict. Contact admissions support.'}
                    </dd>
                  </div>
                </dl>
              )}
            </div>

            <div className="cp-card-actions">
              <button
                type="button"
                className="cp-btn cp-btn-primary"
                onClick={() => void handlePayOrRetry()}
                disabled={paymentLoading}
              >
                {paymentLoading ? 'Submitting...' : 'Pay / Retry Exam Fee'}
              </button>
            </div>
          </section>

          {/* Section 2: Admit Card Status & Download */}
          <section id="section-card" className="cp-card" aria-labelledby="heading-card">
            <div className="cp-card-header">
              <div>
                <h2 id="heading-card" className="cp-card-title">
                  Admit Card
                </h2>
                <p className="cp-card-desc">
                  Live credential readiness from <code>GET /credentials/card</code> and authenticated
                  PDF download.
                </p>
              </div>
              {cardData && (
                <span className={`cp-badge cp-badge-${cardData.kind}`}>{cardData.kind}</span>
              )}
            </div>

            <div className="cp-card-body" aria-live="polite">
              {cardLoading && !cardData && (
                <p className="cp-loading">Checking admit card status...</p>
              )}

              {cardError && (
                <div className="cp-alert cp-alert-danger" role="alert">
                  Card check failed ({cardError}).
                </div>
              )}

              {photoUnresolved && !photoUploading && (
                <p className="cp-empty">
                  Photo upload outcome is unknown. Use Retry Upload (Same Key) before downloading.
                </p>
              )}

              {!photoUnresolved && !cardLoading && !cardError && !cardData && (
                <div className="cp-empty">Card status unavailable. Click Refresh Status to check.</div>
              )}

              {cardData && (
                <dl className="cp-kv">
                  <div className="cp-kv-item">
                    <dt>State</dt>
                    <dd>
                      <strong>{cardData.kind}</strong>
                    </dd>
                  </div>
                  {activeCardVersion !== null && (
                    <div className="cp-kv-item">
                      <dt>Version</dt>
                      <dd className="cp-tabular">v{activeCardVersion}</dd>
                    </div>
                  )}
                  {activeCardId && (
                    <div className="cp-kv-item cp-kv-full">
                      <dt>Card ID</dt>
                      <dd>
                        <code>{activeCardId}</code>
                      </dd>
                    </div>
                  )}
                  <div className="cp-kv-item cp-kv-full">
                    <dt>Details</dt>
                    <dd>
                      {cardData.kind === 'ready' &&
                        'Your active admit card PDF is ready to download.'}
                      {cardData.kind === 'replacement-queued' &&
                        'A replacement card is queued. Your current card remains valid and downloadable until the replacement activates.'}
                      {cardData.kind === 'awaiting-allocation' &&
                        'Seat allocation has not completed for this candidate yet.'}
                      {cardData.kind === 'queued' &&
                        'Initial admit card generation is queued.'}
                      {cardData.kind === 'reissuing' &&
                        `Admit card reissue (v${cardData.version}) is in progress. No active card is available for download.`}
                    </dd>
                  </div>
                </dl>
              )}

              {cardPolling && (
                <p className="cp-poll-banner">
                  Polling card readiness ({cardPollCount}/{MAX_CARD_POLLS})...{' '}
                  <button
                    type="button"
                    className="cp-link-btn"
                    onClick={stopCardPolling}
                  >
                    Stop polling
                  </button>
                </p>
              )}

              {!cardPolling && shouldAutoPollCard(cardData) && cardPollCount >= MAX_CARD_POLLS && (
                <p className="cp-muted">
                  Auto-polling paused after {MAX_CARD_POLLS} checks. Use Refresh Status to check
                  again.
                </p>
              )}

              {downloadNotice && (
                <div className="cp-alert cp-alert-success">{downloadNotice}</div>
              )}
              {downloadError && (
                <div className="cp-alert cp-alert-danger" role="alert">
                  {downloadError}
                </div>
              )}
            </div>

            <div className="cp-card-actions">
              <button
                type="button"
                className="cp-btn cp-btn-primary"
                onClick={() => void handleDownloadCard()}
                disabled={!canDownloadCard || downloadLoading}
              >
                {downloadLoading ? 'Downloading PDF...' : 'Download Admit Card PDF'}
              </button>
              <button
                type="button"
                className="cp-btn cp-btn-secondary"
                onClick={handleRefreshCard}
                disabled={cardLoading || photoUnresolved}
              >
                {cardLoading ? 'Refreshing...' : 'Refresh Status'}
              </button>
            </div>
          </section>

          {/* Section 3: Photo Upload & Reissue */}
          <section id="section-photo" className="cp-card" aria-labelledby="heading-photo">
            <div className="cp-card-header">
              <div>
                <h2 id="heading-photo" className="cp-card-title">
                  Candidate Photo Reissue
                </h2>
                <p className="cp-card-desc">
                  Upload a raw non-interlaced PNG (max 200 KiB, up to 512&times;512 px). A new photo
                  revokes the prior card and queues a reissue.
                </p>
              </div>
              {photoReceipt && <span className="cp-badge cp-badge-reissuing">202 accepted</span>}
            </div>

            <form className="cp-card-form" onSubmit={(e) => void handlePhotoUpload(e)}>
              <div className="cp-card-body">
                <div className="cp-field">
                  <label className="cp-label" htmlFor="candidate-photo-input">
                    Select PNG photo
                  </label>
                  <input
                    ref={fileInputRef}
                    id="candidate-photo-input"
                    className="cp-file-input"
                    type="file"
                    accept="image/png,.png"
                    disabled={photoUploading || photoUnresolved}
                    onChange={(e) => void handlePhotoSelected(e)}
                  />
                </div>

                {stagedPhoto && (
                  <div className="cp-file-summary">
                    <dl className="cp-kv">
                      <div className="cp-kv-item">
                        <dt>File</dt>
                        <dd>{stagedPhoto.name}</dd>
                      </div>
                      <div className="cp-kv-item">
                        <dt>Size</dt>
                        <dd className="cp-tabular">
                          {(stagedPhoto.bytes.byteLength / 1024).toFixed(1)} KiB / 200 KiB
                        </dd>
                      </div>
                      <div className="cp-kv-item">
                        <dt>Dimensions</dt>
                        <dd className="cp-tabular">
                          {stagedPhoto.inspection.width !== null &&
                          stagedPhoto.inspection.height !== null
                            ? `${stagedPhoto.inspection.width} x ${stagedPhoto.inspection.height} px`
                            : 'Unparsed'}
                        </dd>
                      </div>
                      <div className="cp-kv-item">
                        <dt>Content-Type</dt>
                        <dd>
                          <code>{stagedPhoto.contentType}</code>
                        </dd>
                      </div>
                      <div className="cp-kv-item cp-kv-full">
                        <dt>Idempotency-Key (retained for identical file retries)</dt>
                        <dd>
                          <code>{photoIdempotencyKey}</code>
                        </dd>
                      </div>
                    </dl>

                    {stagedPhoto.inspection.warnings.length > 0 && (
                      <ul className="cp-warning-list">
                        {stagedPhoto.inspection.warnings.map((warning) => (
                          <li key={warning}>{warning}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                {!stagedPhoto && (
                  <div className="cp-empty">
                    Choose a PNG file to stage it with an{' '}
                    <code>Idempotency-Key</code>.
                  </div>
                )}

                <div aria-live="polite">
                  {photoReceipt && (
                    <div className="cp-alert cp-alert-success">
                      <strong>202 Accepted:</strong> Photo request receipt for card{' '}
                      <code>{photoReceipt.cardId}</code> (version v{photoReceipt.version}). See Admit
                      Card for the current status.
                    </div>
                  )}

                  {photoError && (
                    <div className="cp-alert cp-alert-danger" role="alert">
                      {photoError}
                    </div>
                  )}
                </div>
              </div>

              <div className="cp-card-actions">
                <button
                  type="submit"
                  className="cp-btn cp-btn-primary"
                  disabled={!stagedPhoto || photoUploading}
                >
                  {photoUploading
                    ? 'Uploading PNG...'
                    : photoUnresolved
                      ? 'Retry Upload (Same Key)'
                      : 'Upload Photo & Reissue Card'}
                </button>
                {photoIdempotencyKey && !photoUnresolved && photoErrorStatus === 409 && (
                  <button
                    type="button"
                    className="cp-btn cp-btn-secondary"
                    onClick={handleNewPhotoKey}
                  >
                    Generate New Key
                  </button>
                )}
              </div>
            </form>
          </section>

          {/* Section 4: Public QR Check */}
          <section id="section-qr" className="cp-card" aria-labelledby="heading-qr">
            <div className="cp-card-header">
              <div>
                <h2 id="heading-qr" className="cp-card-title">
                  Public QR Validity Check
                </h2>
                <p className="cp-card-desc">
                  Unauthenticated validity lookup via <code>GET /credentials/qr/&#123;id&#125;</code>
                  . Returns boolean validity only, with no personal details.
                </p>
              </div>
              {qrResult && (
                <span className={`cp-badge ${qrResult.valid ? 'cp-badge-paid' : 'cp-badge-review'}`}>
                  {qrResult.valid ? 'valid' : 'invalid'}
                </span>
              )}
            </div>

            <form className="cp-card-form" onSubmit={(e) => void handleQrSubmit(e)}>
              <div className="cp-card-body">
                <div className="cp-field">
                  <label className="cp-label" htmlFor="qr-card-id-input">
                    Admit card UUID
                  </label>
                  <div className="cp-input-group">
                    <input
                      id="qr-card-id-input"
                      className="cp-input"
                      type="text"
                      value={qrInput}
                      onChange={(e) => setQrInput(e.target.value)}
                      placeholder="e.g. 550e8400-e29b-41d4-a716-446655440000"
                      autoComplete="off"
                      spellCheck={false}
                    />
                    {activeCardId && (
                      <button
                        type="button"
                        className="cp-btn cp-btn-secondary"
                        onClick={() => {
                          setQrInput(activeCardId);
                          setQrError(null);
                        }}
                      >
                        Use current card ID
                      </button>
                    )}
                  </div>
                </div>

                <div aria-live="polite">
                  {qrLoading && <p className="cp-loading">Verifying card QR identifier...</p>}

                  {qrError && (
                    <div className="cp-alert cp-alert-danger" role="alert">
                      QR check failed ({qrError}).
                    </div>
                  )}

                  {qrResult && (
                    <div
                      className={`cp-alert ${
                        qrResult.valid ? 'cp-alert-success' : 'cp-alert-danger'
                      }`}
                    >
                      <div>
                        <strong>{qrResult.valid ? 'Valid card' : 'Invalid or revoked card'}</strong>
                      </div>
                      <div className="cp-muted">
                        Checked ID: <code>{qrResult.checkedId}</code> · Personal details withheld
                        by design.
                      </div>
                    </div>
                  )}

                  {!qrLoading && !qrError && !qrResult && (
                    <div className="cp-empty">
                      Enter a card UUID to verify whether it is currently active.
                    </div>
                  )}
                </div>
              </div>

              <div className="cp-card-actions">
                <button type="submit" className="cp-btn cp-btn-primary" disabled={qrLoading}>
                  {qrLoading ? 'Verifying...' : 'Verify Card QR'}
                </button>
              </div>
            </form>
          </section>
        </div>

        {/* Section 5: Results & Revisions (Full width below grid) */}
        <section id="section-results" className="cp-card cp-card-wide" aria-labelledby="heading-results">
          <div className="cp-card-header">
            <div>
              <h2 id="heading-results" className="cp-card-title">
                Exam Results &amp; Revision History
              </h2>
              <p className="cp-card-desc">
                Independent serving view from <code>GET /serving/result</code> and{' '}
                <code>GET /serving/result/revisions</code>.
              </p>
            </div>
            <button
              type="button"
              className="cp-btn cp-btn-secondary"
              onClick={() => {
                const signal = sessionAbortRef.current?.signal;
                if (signal && !signal.aborted) {
                  void loadResults(token, signal);
                }
              }}
              disabled={resultsLoading}
            >
              {resultsLoading ? 'Loading...' : 'Refresh Results'}
            </button>
          </div>

          <div className="cp-card-body" aria-live="polite">
            {resultsLoading && !resultOutcome && !resultsError && (
              <p className="cp-loading">Loading candidate result and revision history...</p>
            )}

            {resultsError && (
              <div className="cp-alert cp-alert-danger" role="alert">
                Results unavailable ({resultsError}).
              </div>
            )}

            {!resultsLoading && !resultsError && resultOutcome?.status === 'unpublished' && (
              <div className="cp-empty">
                <strong>202 Unpublished:</strong> Result has not been published yet for{' '}
                <code>{resultOutcome.candidateId || candidateId || 'this candidate'}</code>.
              </div>
            )}

            {resultOutcome?.status === 'published' && (
              <div className="cp-result-panel">
                <div className="cp-metrics">
                  <div className="cp-metric">
                    <span className="cp-metric-label">Rank</span>
                    <span className="cp-metric-value cp-tabular">#{resultOutcome.result.rank}</span>
                  </div>
                  <div className="cp-metric">
                    <span className="cp-metric-label">Normalized Marks</span>
                    <span className="cp-metric-value cp-tabular">
                      {resultOutcome.result.normalised}
                    </span>
                  </div>
                  <div className="cp-metric">
                    <span className="cp-metric-label">Active Revision</span>
                    <span className="cp-metric-value cp-tabular">
                      Rev {resultOutcome.result.revision}
                    </span>
                  </div>
                  <div className="cp-metric">
                    <span className="cp-metric-label">Shift</span>
                    <span className="cp-metric-value">{resultOutcome.result.shift}</span>
                  </div>
                </div>

                <dl className="cp-kv">
                  <div className="cp-kv-item cp-kv-full">
                    <dt>Publication reason</dt>
                    <dd>{resultOutcome.result.reason}</dd>
                  </div>
                  <div className="cp-kv-item">
                    <dt>Published at</dt>
                    <dd>{formatDateTime(resultOutcome.result.publishAt)}</dd>
                  </div>
                  <div className="cp-kv-item">
                    <dt>Previous revision</dt>
                    <dd className="cp-tabular">
                      {resultOutcome.result.previousRevision !== null
                        ? `Rev ${resultOutcome.result.previousRevision}`
                        : 'None (initial release)'}
                    </dd>
                  </div>
                  <div className="cp-kv-item">
                    <dt>Raw quarter marks / Wrong</dt>
                    <dd className="cp-tabular">
                      {resultOutcome.result.quarters} quarters · {resultOutcome.result.wrong} wrong
                    </dd>
                  </div>
                  <div className="cp-kv-item">
                    <dt>Key &amp; Scorer</dt>
                    <dd>
                      Key v{resultOutcome.result.keyVersion} · Answer v
                      {resultOutcome.result.answerVersion} · {resultOutcome.result.scorerVersion}
                    </dd>
                  </div>
                  <div className="cp-kv-item">
                    <dt>Sheet ID</dt>
                    <dd>
                      <code>{resultOutcome.result.sheetId}</code>
                    </dd>
                  </div>
                  <div className="cp-kv-item">
                    <dt>Normalisation digest</dt>
                    <dd>
                      <code className="cp-digest">{resultOutcome.result.normalisationDigest}</code>
                    </dd>
                  </div>
                </dl>

                {Array.isArray(resultOutcome.result.outcomes) &&
                  resultOutcome.result.outcomes.length > 0 && (() => {
                    const counts = summarizeOutcomes(resultOutcome.result.outcomes);
                    return (
                      <div className="cp-outcomes-summary">
                        <span className="cp-label">Question outcomes ({resultOutcome.result.outcomes.length}):</span>
                        <div className="cp-outcome-chips">
                          <span className="cp-chip cp-chip-correct">Correct: {counts.correct}</span>
                          <span className="cp-chip cp-chip-wrong">Wrong: {counts.wrong}</span>
                          <span className="cp-chip cp-chip-blank">Blank: {counts.blank}</span>
                          <span className="cp-chip cp-chip-dropped">Dropped: {counts.dropped}</span>
                        </div>
                      </div>
                    );
                  })()}
              </div>
            )}

            <div className="cp-revisions">
              <h3 className="cp-subheading">Published Revision History</h3>
              {revisions.length === 0 ? (
                <p className="cp-muted">
                  {resultsError
                    ? 'Revision history could not be loaded.'
                    : 'No published revisions recorded yet.'}
                </p>
              ) : (
                <div className="cp-table-wrap">
                  <table className="cp-table">
                    <thead>
                      <tr>
                        <th>Revision</th>
                        <th>Prev</th>
                        <th>Rank</th>
                        <th>Normalized</th>
                        <th>Quarters</th>
                        <th>Key</th>
                        <th>Published</th>
                        <th>Reason</th>
                      </tr>
                    </thead>
                    <tbody>
                      {revisions.map((rev) => (
                        <tr
                          key={rev.revision}
                          className={
                            resultOutcome?.status === 'published' &&
                            resultOutcome.result.revision === rev.revision
                              ? 'cp-row-active'
                              : undefined
                          }
                        >
                          <td className="cp-tabular">
                            <strong>Rev {rev.revision}</strong>
                          </td>
                          <td className="cp-tabular">
                            {rev.previousRevision !== null ? `Rev ${rev.previousRevision}` : '—'}
                          </td>
                          <td className="cp-tabular">#{rev.rank}</td>
                          <td className="cp-tabular">{rev.normalised}</td>
                          <td className="cp-tabular">{rev.quarters}</td>
                          <td className="cp-tabular">v{rev.keyVersion}</td>
                          <td>{formatDateTime(rev.publishAt)}</td>
                          <td>{rev.reason}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
