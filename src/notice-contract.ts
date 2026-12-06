import {createHash} from 'node:crypto';
import {z} from 'zod';

export const noticeChannel = z.enum(['sms', 'whatsapp']);
export type NoticeChannel = z.infer<typeof noticeChannel>;
// Only fixture references travel through this simulator. No phone number is accepted.
export const syntheticCandidate = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,79}$/);
export const noticePage = z.object({
  revision: z.number().int().positive(),
  publishAt: z.iso.datetime(),
  releasedAt: z.iso.datetime(),
  expectedCount: z.number().int().positive().max(1_000_000),
  identityDigest: z.string().regex(/^[a-f0-9]{64}$/),
  candidates: z.array(syntheticCandidate).min(1).max(100)
}).strict().refine(p => Date.parse(p.releasedAt) >= Date.parse(p.publishAt), 'Early notice release')
  .refine(p => new Set(p.candidates).size === p.candidates.length, 'Duplicate page identity');
export const noticeSubmission = z.object({
  key: z.string().regex(/^result-notice:[a-f0-9]{64}$/),
  revision: z.number().int().positive(),
  candidateId: syntheticCandidate,
  channel: noticeChannel,
  template: z.literal('result-available-v1')
}).strict();
export type NoticeSubmission = z.infer<typeof noticeSubmission>;
export const noticeReceipt = z.object({
  id: z.uuid(), key: noticeSubmission.shape.key,
  deliveredAt: z.iso.datetime(), status: z.literal('delivered')
}).strict();
export function providerKey(revision: number, candidateId: string, channel: NoticeChannel) {
  return 'result-notice:' + createHash('sha256')
    .update(JSON.stringify(['exam-2026', revision, candidateId, channel, 'result-available-v1'])).digest('hex');
}
export function defaultOutcome(candidateId: string, channel: NoticeChannel): 'delivered' | 'dropped' {
  // Numeric fixture cohorts have exactly one silent drop in every fifty IDs.
  const ordinal = /-(\d+)$/.exec(candidateId);
  const value = ordinal ? Number(BigInt(ordinal[1]) % 50n) : createHash('sha256').update(candidateId).digest().readUInt32BE();
  return channel === 'sms' && value % 50 === 0 ? 'dropped' : 'delivered';
}
export function localSimulatorUrl(raw: string) {
  const url = new URL(raw);
  if (url.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]', 'simulator', 'notice-simulator', 'delivery', 'serving'].includes(url.hostname)
      || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new Error('Notification transport requires a local simulator root URL');
  }
  return url.origin;
}
