export type Question={accepted:string[];dropped:boolean};
export type AnswerKey={ [shift:string]:Question[] };
export type ScoreInput={candidateId:string;sheetId:string;shift:string;dob:string;answers:(string|null)[]};
export function score(answers:(string|null)[],key:Question[]){
 if(answers.length!==key.length)throw new Error('Answer count differs from key');
 let quarters=0,wrong=0;const outcomes=key.map((q,i)=>{if(q.dropped){quarters+=4;return 'dropped';}if(answers[i]===null)return 'blank';if(q.accepted.includes(answers[i]!)){quarters+=4;return 'correct';}quarters--;wrong++;return 'wrong';});
 return {quarters,wrong,outcomes};
}
export function population(values:number[]){if(!values.length)throw new Error('Empty population');const mean=values.reduce((a,b)=>a+b,0)/values.length;return {n:values.length,mean,sd:Math.sqrt(values.reduce((s,v)=>s+(v-mean)**2,0)/values.length)};}
export function round2(n:number){return Math.sign(n)*Math.round((Math.abs(n)+Number.EPSILON)*100)/100;}
export function normalise(rows:(ScoreInput&ReturnType<typeof score>)[]){
 const ordered=[...rows].sort((a,b)=>a.candidateId<b.candidateId?-1:1),overall=population(ordered.map(r=>r.quarters/4));
 const shifts=Object.fromEntries([...new Set(ordered.map(r=>r.shift))].sort().map(s=>[s,population(ordered.filter(r=>r.shift===s).map(r=>r.quarters/4))]));
 const results=ordered.map(r=>{const s=shifts[r.shift];return {...r,normalised:round2(s.sd===0?overall.mean:(r.quarters/4-s.mean)/s.sd*overall.sd+overall.mean)};});
 results.sort((a,b)=>b.normalised-a.normalised||a.wrong-b.wrong||a.dob.localeCompare(b.dob)||a.candidateId.localeCompare(b.candidateId));
 return {parameters:{rule:'population-v1-zero-to-overall-mean',overall,shifts},results:results.map((r,i)=>({...r,rank:i+1}))};
}
