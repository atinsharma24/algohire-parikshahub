# ADR 0005: Stage initial shortfalls and version canonical input

Status: **Implemented**. Recorded 6 December 2026.

## Context

Infeasibility is an operator capacity decision, not an infrastructure retry.

## Decision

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


## Alternatives

Repeated retries, initial partial activation and global replacement of an active cohort are rejected.

## Consequences

Historical blocked plans remain inspectable. Add capacity and submit a fresh request; after activation the source cohort and slots are frozen. SHARE locks can block payments during planning. Shortfall witnesses are not a unique procurement recommendation.

## Scenario and invariant

Scenario 2, invariants 2/3: staged assignments never become active allocations or SeatAllocated/AllocationClosed events.

## Validation evidence

`src/domain.ts`, `src/admissions.ts`, migrations admissions/0005, `tests/allocation-plan.test.ts`, `tests/integration/allocation.test.ts`; prior native shortage, deduplication, capacity recovery and verification pass in allocation-final.json.

[Decision index](README.md) · [Evidence ledger](validation.md)
