# ADR 0017: Duplicate capture detection and compensation

Status: **Approved, not implemented**. Recorded 6 December 2026.

## Context

Database fences cannot prevent a provider ignoring an idempotency key or a late capture on a previously failed attempt.

## Decision

Retain capture IDs across all attempts. Choose one settling capture per obligation, refund every extra capture using its own stable compensation key, and keep reconciliation checking failed attempts for late success. An upheld paid objection additionally refunds its settling capture. Captured/paid is monotonic; conflicting evidence alerts without withdrawing eligibility.

## Alternatives

Ignoring old failed attempts misses late money movement. Claiming unconditional exactly-once charge from local locks is incorrect.

## Consequences

Compensation provides eventual net-once with a visible double-charge interval, not a guarantee that no duplicate charge ever occurred. Exactly-once refund still depends on provider refund idempotency; over-refund requires review.

## Scenario and invariant

Invariant 1: expected net is one obligation amount, or zero for an upheld objection, after reconciliation.

## Validation evidence

No compensation code exists. Pending: late-success-after-decline and extra-capture fixtures, random evidence order, stable refund keys, net ledger equality and alert checks. Baseline simulator uniqueness is not proof against a non-idempotent provider.

[Decision index](README.md) · [Evidence ledger](validation.md)
