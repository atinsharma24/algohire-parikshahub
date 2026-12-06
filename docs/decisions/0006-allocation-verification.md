# ADR 0006: Durable allocation recomputation and tamper detection

Status: **Implemented**. Recorded 6 December 2026.

## Context

The historical second allocation enqueue was deduplicated, so its live table comparison did not prove a rerun.

## Decision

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


## Alternatives

Reusing a fixed allocation effect key proves enqueue deduplication only. Throwing on mismatch before committing loses the evidence.

## Consequences

Integrate migration 0004, allocation API/worker, verification worker and scenario runner together. Verification covers initial seats only; cancellation replay, photos, DOB and downstream delivery are outside its current scope.

## Scenario and invariant

Scenario 2 must record a non-null verification job and matches:true; altered table, stored hash or input must produce durable mismatch and dead state.

## Validation evidence

`src/admissions.ts`, `scripts/scenario.ts`, admissions/0004 and `tests/integration/allocation.test.ts` cover this path. Earlier native real-worker tests pass each tamper check and restoration. The stored v1 fixture differs from v2. Integrated host runs on `2163c7c`, `453b594` and `e50cd50` recorded a verification job with `matches:true`. The final run skipped the three isolated Allocation integration tests. Activation at 900,000 candidates remains unmeasured. [Validation ledger](validation.md)

[Decision index](README.md) · [Evidence ledger](validation.md)
