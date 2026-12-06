# ADR 0007: Monotonic fee evidence and reconciliation

Status: **Implemented baseline; extensions approved, not implemented**. Recorded 6 December 2026.

## Context

Callbacks and status queries may be late, duplicated or disagree after a timeout.

## Decision

Baseline uses one stable exam-fee operation per candidate, authenticated matching evidence, provider ledger uniqueness and a conditional paid transition/event. Timeout remains pending; status reconciliation recovers ambiguity. Paid never regresses; contradictions are retained. Review is absorbing without explicit resolution. Future obligations and attempts are in ADRs 0016–0017.

## Alternatives

Callback-only, query-only and latest-arrival-wins can lose an accepted payment or remove eligibility after allocation.

## Consequences

Exactly-once charge depends on provider idempotency. Current schema supports only the exam fee; explicit definite failure/new attempt and refunds are absent. A paid request still relies on provider deduplication.

## Scenario and invariant

Scenario 1 and invariant 1, conditional on provider behavior; no objection refund claim.

## Validation evidence

`src/admissions.ts`, `src/gateway.ts`, `src/domain.ts`, simulator/admissions migrations, `tests/gateway.test.ts`; historical host scenario 1 reports 12 charges and duplicate/hour-late callbacks.

[Decision index](README.md) · [Evidence ledger](validation.md)
