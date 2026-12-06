# Allocation decisions and integration status

## ADR 1: durable deterministic verification

The baseline second allocate request was deduplicated by the fixed effect key; its
scenario compared the live table with itself. Each request now gets a distinct job.
`POST /allocate/verify` creates an `allocate-verify` job, consumed by
`MODE=allocation-verify`. It reads the eligible paid/waived cohort and slots under
allocation lock 8101, canonicalizes input in stable JavaScript string order, recomputes
both normal and reversed inputs, and compares input hash, stored output hash and
actual candidate/seat pairs. Verification rows and terminal done/dead state commit
atomically. Mismatch records an alert and is never retried. No assignments or events
are changed by verification. Ordinary allocation reruns also compare output and table.

Alternative: reuse the allocation job's original fixed effect key. Rejected because
that proves only idempotent enqueue, not deterministic recomputation. Hash evidence
is intentionally durable even on mismatch; throwing within the transaction would
roll that evidence back. Infrastructure failures still use the existing retry path.

Run migration 0004 and deploy the added verification worker before the updated
scenario runner. Existing event contracts are unchanged. This is initial allocation
verification only; cancellation log replay must be added with the future cancellation
workflow. It does not currently verify photos, DOB or downstream delivery.

## Validation ledger

Baseline: `7a614c5`, clean isolated feature worktree. Offline `npm ci --offline
--ignore-scripts` failed with ENOTCACHED for ylru 1.4.0; existing local node_modules
were copied into this worktree without changing the original checkout. Sandboxed
localhost tests fail with EPERM; approved isolated native runs use new temporary
PostgreSQL and S3 processes, with no Docker access. Native PostgreSQL requires a
short socket directory; the harness now uses a unique /private/tmp directory.

Exact commands and final counts are recorded below as each gate completes.
The full Docker/broker scenario suite and 900k allocation remain integration gates,
not verified results from this branch.

Proof gate: `npm run check` exit 0; `npm test` tests 13, pass 13, fail 0;
`node --import tsx scripts/native-verify.ts` tests 5, pass 5, fail 0,
`nativeIntegrationPassed:true`, `containers:false`, `brokerTested:false`.
See `docs/evidence/allocation-verification-step1.json` for actual pass/tamper hashes.

## ADR 2: free-first v1 and explicit v2

Free-first scans all compatible bucket choices for room before expanding any
occupants. During one search memberships never change; expansion before finding a
free choice affects only discarded search bookkeeping. Full buckets stay full.
The frozen baseline reference in `tests/reference/allocation-v1.ts` and 2,000 seeded
contended fixtures assert exact v1 assignments or the same infeasibility. This gate
passed before enabling v2.

New plans use `complete-canonical-augment-v2`: full-bucket occupants enter the BFS in
descending canonical applicant order, including ID ties. Concrete seats still go to
bucket members in ascending applicant order. Existing active v1 runs explicitly use
their stored policy for verification and allocation reruns; they are never upgraded.
Unknown policies fail rather than silently falling back.

Counterexample: plain seats N×2, S×1; A then B prefer N/S/E; C prefers N/E/W.
V1 moves A to S. V2 moves B to S and keeps A and C in N. Latest-first protects the
earlier applicant on this path; it does not globally optimize the preference vector.
A frozen reference plus seeded regressions checks determinism, and independent
individual-seat exhaustive oracles check feasibility and maximum cardinality.

Alternatives: keep v1 insertion-order traversal (rejected for new runs because of
this counterexample); constrained-first greedy (can falsely reject feasible cohorts);
rank-maximal matching or minimum total rank cost (can sacrifice earlier applicants).
D-lex, exact lexicographic preference minimization in applicant order among complete
matchings, is an approved **deferred future alternative**, not implemented. It would
need an exact alternating residual path/cycle refinement, its own exhaustive rank
vector oracle and contended benchmark. V2 is not a substitute claim for D-lex.

## ADR 3: staged initial shortfalls and input versions

`planAllocation` continues after failed searches and returns a maximum-cardinality
matching, ordered unplaced applicants, Hall shortfall certificates and counts.
`allocate` remains the all-or-nothing compatibility wrapper. Each certificate lists
reachable district/capability buckets and capacities, witness applicant IDs, demand
and a lower bound on missing compatible capacity. Every witness applicant's entire
acceptable neighborhood lies in those buckets; demand exceeds capacity. Identical
bucket sets merge witnesses. Different certificates can overlap: **do not sum their
deficits**. Empty neighborhoods have no existing bucket; unplaced applicants retain
preferences and required capabilities so the operator can identify capacity to add.
The report is a constraint witness, not a unique procurement recommendation.

Initial shortfall persists `allocation_runs(status='blocked', deficit, plan)` and an
alert, with the job **done**, not pending/dead. No allocations, SeatAllocated or
AllocationClosed events are written. There is no initial partial activation endpoint.
An identical canonical input is a no-op with no second run or alert. A fresh request
has a fresh job ID; adding seats changes the input hash and permits a new version.
A complete new version activates atomically. Migration 0005 defaults historic runs
to active and permits only one active run. Historical blocked plans remain visible.
After activation, the cohort and seat input remain frozen and changes fail verification.
The operator-facing report is at `GET /admin/state` under `runs[].deficit` and
`runs[].plan`; staged assignments are never returned as active `allocations`.

Alternatives: repeatedly retry infeasible input (wastes work, no new information);
automatically activate the partial plan (violates complete initial allocation);
replace an existing active cohort on every request (would move unaffected people).
All rejected. Input hashes are versions of canonical eligibility/preferences/needs
and explicit slots, not mutable operator labels. IDs use stable JavaScript string
order; timestamps come from database ISO UTC. Database SHARE locks freeze source
rows and allocations during planning/verification, including direct owner writes;
lock 8101 serializes allocation owners. This can block payments while the planner
runs. Infrastructure errors retain existing bounded retries.

## ADR 4: cancellation is future Strong work

Approved phase 1 freezes every unaffected assignment and replans only displaced
applicants against free, active compatible slots **in each displaced applicant's
original shift**. A failed repair is staged with a per-shift shortfall report. The
base allocation plus a cancellation log replayed in sequence order defines reruns;
a fresh global solve would violate frozen-unaffected behavior. Future verification
must replay that log. None of this cancellation workflow is implemented here.

Future credentials integration needs a versioned SeatReassigned event addressed to
credentials, immediate old-card/QR invalidation at the revision fence, card reissue
and a deduplicated notification intent. It must not emit another AllocationClosed
manifest or change assessment roster shifts. Cancellation partial activation needs
its own explicit policy and authorization; the initial allocator never does it.
No scoring, serving, QR or cancellation implementation is changed by this branch.

Separate deferred phase 2 minimizes unplaced displaced applicants, then externally
visible moves of unaffected applicants, shift changes, preference degradation, and
finally protects earlier applicants with stable tie-breaks. A capability-seat change
inside the same centre/shift is externally invisible while cards omit seat numbers.
Example limitation of phase 1: an unaffected plain applicant occupies the only ground
seat; a plain seat is free at the same site/shift, and a displaced ground-needing
applicant cannot fit. Freezing the unaffected applicant produces a shortfall; a
same-site capability move could repair it. Exact min-cost residual flow, or a bounded
same-site/single-hop repair with explicitly weaker guarantees, belongs on a separate
future branch with independent oracles. No phase 2 optimality is claimed.

## Limits and supervisor integration

No contended scale or 900k DB activation measurement is claimed. The historical
10k benchmark is a friendly first-choice pure fixture. Latest-first sorting and
occupant BFS can still be expensive; outbox events are inserted individually in one
large transaction with no lease heartbeat. Runtime row locks fence concurrent job
claims, but activation latency, payment lock time, host failure, broker delivery and
900k memory remain unmeasured. One frozen cohort and explicit slot capacity only;
no shift balancing, incremental activation or cancellation support was added.

Commit attempt failed before staging: Git could not create the linked worktree's
`index.lock` outside the writable sandbox. No commits were created. The supervisor
must review this localized diff and commit from an authorized environment. Do not
merge into the dirty original checkout or touch its services during this task.
Integrate migrations 0004/0005 and the new `allocation-verification-worker` service
with the allocation API/worker and scenario runner as one release. In an authorized
isolated host project, run scenarios 1, 2, 4, 7, 10, 11 (and existing 12 serving tests
from its owner branch) before reasserting Minimum. Scenario 2 must contain a non-null
verification job and `matches:true`, not a no-op table comparison. Scenario 3 remains
unimplemented. Preserve any host serving/editor changes separately.

Final gate (after all implementation changes):

```text
npm run check
> tsc --noEmit
exit 0

npm test
ℹ tests 18
ℹ suites 0
ℹ pass 18
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0

node --import tsx scripts/native-verify.ts
ℹ tests 7
ℹ suites 0
ℹ pass 7
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
nativeIntegrationPassed:true, containers:false, brokerTested:false
```

Final integration tests use a real verification worker process. Negative checks
independently alter actual assignments, stored output hash and an unused slot's
canonical input; every verification is dead with durable mismatch evidence, then
passes again after restoration. Stored v1 is tested with a fixture where v2 would
produce a different assignment. Staged scribe shortage, identical-input deduplication,
no initial activation/events, capacity addition and subsequent verification pass.
See `docs/evidence/allocation-final.json`. Full local stdout/stderr is retained in
ignored `docs/evidence/allocation-unit-final.log`, `allocation-native-final.log` and
`allocation-typecheck-final.log`; expected immutability/owner-permission rejection
messages in the native log are assertions of negative controls, not test failures.
Diff whitespace review passed. Source and new evidence contain only synthetic local
fixtures; no candidate personal data, credentials from accounts or remote endpoints
were introduced. The repository remains uncommitted for supervisor review.
