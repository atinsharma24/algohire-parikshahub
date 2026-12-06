import {randomUUID} from 'node:crypto';
import {sha256,identityDigest} from '../../src/result-contract.js';
const hash='a'.repeat(64);
export function fixture(revision=1){
 const meta={revision,previousRevision:revision===1?null:revision-1,workflowId:randomUUID(),keyVersion:revision,normalisationDigest:hash,publishAt:'2090-01-01T12:00:00.000Z',reason:'Reviewed final key',count:2,identityDigest:identityDigest(['demo-1','demo-2'])};
 const results=[1,2].map(i=>({candidateId:`demo-${i}`,shift:'s1',sheetId:`sheet-${i}`,imageDigest:hash,keyVersion:revision,answerVersion:1,scorerVersion:'quarters-v1',quarters:i===1?16:-4,wrong:i===1?0:4,outcomes:Array(4).fill(i===1?'correct':'wrong'),normalised:i===1?4:-1,rank:i}));
 const snapshot={format:1 as const,...meta,results};
 const bytes=Buffer.from(JSON.stringify(snapshot)),digest=sha256(bytes);
 return {snapshot,bytes,event:{...meta,objectKey:`results/${digest}.json`,sha256:digest}};
}
