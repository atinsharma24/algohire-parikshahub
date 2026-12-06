export type Candidate = {id:string; appliedAt:string; preferences:string[]; ground:boolean; scribe:boolean};
export type Seat = {id:string; centre:string; shift:string; district:string; ground:boolean; scribe:boolean};
export const allocationPolicies=['complete-canonical-augment-v1','complete-canonical-augment-v2'] as const;
export type AllocationPolicy=typeof allocationPolicies[number];
export const currentAllocationPolicy:AllocationPolicy='complete-canonical-augment-v2';
const compare=(a:string,b:string)=>a<b?-1:a>b?1:0;
// Capacitated bipartite matching over district/capability buckets. Augmenting paths
// repair greedy placements, including conflicts across preference tiers.
export type ShortfallCertificate={buckets:{district:string;ground:boolean;scribe:boolean;capacity:number}[];capacity:number;demand:number;shortageAtLeast:number;candidateIds:string[]};
export function allocate(candidates:Candidate[],seats:Seat[],policy:AllocationPolicy=currentAllocationPolicy):Map<string,Seat>{
 const plan=planAllocation(candidates,seats,policy);
 if(plan.unplaced.length)throw new Error('Insufficient compatible capacity; no allocations committed');
 return plan.assignments;
}
export function planAllocation(candidates:Candidate[], seats:Seat[],policy:AllocationPolicy=currentAllocationPolicy) {
 if(!allocationPolicies.includes(policy))throw new Error('Unsupported allocation policy');
 if(new Set(candidates.map(c=>c.id)).size!==candidates.length||new Set(seats.map(s=>s.id)).size!==seats.length)throw new Error('Duplicate identity');
 const ordered=[...candidates].sort((a,b)=>compare(a.appliedAt,b.appliedAt)||compare(a.id,b.id));
 const buckets=new Map<string,{seats:Seat[];members:Set<number>}>();
 for(const seat of [...seats].sort((a,b)=>compare(a.id,b.id))){const key=JSON.stringify([seat.district,seat.ground,seat.scribe]);if(!buckets.has(key))buckets.set(key,{seats:[],members:new Set()});buckets.get(key)!.seats.push(seat);}
 const groups=[...buckets.values()];
 const choices=ordered.map(c=>groups.map((g,i)=>({g,i,rank:c.preferences.indexOf(g.seats[0].district)})).filter(({g,rank})=>rank>=0&&(!c.ground||g.seats[0].ground)&&(!c.scribe||g.seats[0].scribe)).sort((a,b)=>a.rank-b.rank||Number(a.g.seats[0].ground)+Number(a.g.seats[0].scribe)-Number(b.g.seats[0].ground)-Number(b.g.seats[0].scribe)||compare(a.g.seats[0].id,b.g.seats[0].id)).map(x=>x.i));
 const assignment=new Map<number,number>(),unplaced:Candidate[]=[],certificates=new Map<string,ShortfallCertificate>();
 for(let next=0;next<ordered.length;next++){
  // BFS prefers a free bucket before disturbing an earlier placement. Each bucket
  // is visited once per search, avoiding a candidate-by-seat edge matrix.
  const queue=[next],seen=new Set<number>(),parent=new Map<number,{candidate:number;bucket:number}>();let found:{candidate:number;bucket:number}|undefined;
  search:for(let q=0;q<queue.length;q++){
   const candidate=queue[q];
   // Membership is unchanged during search. Earlier expansions are discarded on
   // success, so checking every free choice first preserves v1's exact output.
   for(const bucket of choices[candidate]){if(!seen.has(bucket)&&groups[bucket].members.size<groups[bucket].seats.length){found={candidate,bucket};break search;}}
   for(const bucket of choices[candidate]){if(seen.has(bucket))continue;seen.add(bucket);for(const occupant of policy==='complete-canonical-augment-v2'?[...groups[bucket].members].sort((a,b)=>b-a):groups[bucket].members){if(occupant===next||parent.has(occupant))continue;parent.set(occupant,{candidate,bucket});queue.push(occupant);}}
  }
  if(!found){
   unplaced.push(ordered[next]);
   // Failed BFS exhausts the entire neighborhood. Every reachable bucket is full;
   // its occupants plus the new applicant form an exact Hall deficit witness.
   const indices=[...seen].sort((a,b)=>a-b),key=JSON.stringify(indices);
   const witness=certificates.get(key)||{buckets:indices.map(i=>({district:groups[i].seats[0].district,ground:groups[i].seats[0].ground,scribe:groups[i].seats[0].scribe,capacity:groups[i].seats.length})),capacity:indices.reduce((n,i)=>n+groups[i].seats.length,0),demand:0,shortageAtLeast:0,candidateIds:[]};
   witness.candidateIds=[...new Set([...witness.candidateIds,...queue.map(i=>ordered[i].id)])].sort(compare);
   witness.demand=witness.candidateIds.length;witness.shortageAtLeast=witness.demand-witness.capacity;certificates.set(key,witness);continue;
  }
  let current=found;
  while(true){const old=assignment.get(current.candidate);if(old!==undefined)groups[old].members.delete(current.candidate);assignment.set(current.candidate,current.bucket);groups[current.bucket].members.add(current.candidate);if(current.candidate===next)break;current=parent.get(current.candidate)!;}
 }
 const result=new Map<string,Seat>();
 for(const g of groups){const members=[...g.members].sort((a,b)=>a-b);members.forEach((m,i)=>result.set(ordered[m].id,g.seats[i]));}
 return {assignments:new Map([...result].sort(([a],[b])=>compare(a,b))),unplaced,certificates:[...certificates.values()],stats:{eligible:ordered.length,placed:result.size,unplaced:unplaced.length}};
}
export function feeState(previous:string,incoming:string):string {
 if(previous==='paid')return 'paid';
 if(previous==='review'||incoming==='conflict')return 'review';
 return incoming==='success'?'paid':'pending';
}
