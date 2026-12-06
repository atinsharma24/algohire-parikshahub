import {createHash} from 'node:crypto';
import {z} from 'zod';
export const sha256=(value:string|Uint8Array)=>createHash('sha256').update(value).digest('hex');
const hash=z.string().regex(/^[a-f0-9]{64}$/);
export const resultRow=z.object({
 candidateId:z.string().min(1),shift:z.string().min(1),sheetId:z.string().min(1),
 imageDigest:hash,keyVersion:z.number().int().positive(),answerVersion:z.number().int().positive(),
 scorerVersion:z.string().min(1),quarters:z.number().int(),wrong:z.number().int().nonnegative(),
 outcomes:z.array(z.enum(['correct','wrong','blank','dropped'])).min(4).max(150),
 normalised:z.number().finite(),rank:z.number().int().positive()
}).strict();
export const revisionMetadata=z.object({
 revision:z.number().int().positive(),previousRevision:z.number().int().positive().nullable(),
 workflowId:z.uuid(),keyVersion:z.number().int().positive(),normalisationDigest:hash,
 publishAt:z.iso.datetime(),reason:z.string().min(1).max(1000),
 count:z.number().int().positive().max(10000),identityDigest:hash
});
export const preparedResult=z.object({
 ...revisionMetadata.shape,objectKey:z.string().regex(/^results\/[a-f0-9]{64}\.json$/),sha256:hash
});
export type RevisionMetadata=z.infer<typeof revisionMetadata>;
export type ResultRow=z.infer<typeof resultRow>;
export const snapshotSchema=z.object({format:z.literal(1),...revisionMetadata.shape,results:z.array(resultRow).min(1).max(10000)}).strict();
export const identityDigest=(ids:string[])=>sha256(JSON.stringify([...ids].sort()));
// Validate before opening the atomic import transaction. Hash the original bytes,
// not a reserialized representation, and reject a partial or mixed-key snapshot.
export function verifySnapshot(bytes:Uint8Array,raw:unknown){
 const event=preparedResult.parse(raw);
 if(event.objectKey!==`results/${event.sha256}.json`)throw new Error('Snapshot content address mismatch');
 if(sha256(bytes)!==event.sha256)throw new Error('Snapshot SHA256 mismatch');
 const snapshot=snapshotSchema.parse(JSON.parse(Buffer.from(bytes).toString('utf8')));
 const meta=revisionMetadata.parse(snapshot);
 if(JSON.stringify(meta)!==JSON.stringify(revisionMetadata.parse(event)))throw new Error('Snapshot metadata mismatch');
 const ids=snapshot.results.map(r=>r.candidateId),ranks=snapshot.results.map(r=>r.rank);
 if(ids.length!==event.count||new Set(ids).size!==ids.length||identityDigest(ids)!==event.identityDigest)throw new Error('Snapshot identity manifest mismatch');
 if(new Set(ranks).size!==ranks.length||ranks.some(n=>n>ids.length)||snapshot.results.some(r=>r.keyVersion!==event.keyVersion))throw new Error('Snapshot rank/key mismatch');
 if(event.previousRevision!==(event.revision===1?null:event.revision-1))throw new Error('Revision chain gap');
 return {event,snapshot,meta};
}
