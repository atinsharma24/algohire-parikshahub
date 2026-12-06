# ADR 0016: Financial obligations and explicit assessment rulings

Status: **Approved, not implemented**. Recorded 6 December 2026.

## Context

Exam fees and per-question objection fees cannot share a candidate-only payment primary key or a hardcoded amount.

## Decision

Generalize to unique purpose/ref obligations, immutable evidence and payment attempts. Preserve one exam obligation per candidate; allocation reads only exam-fee eligibility. Open new attempt keys only after definite failure, never timeout. Admissions owns money/objections; assessment owns immutable explicit rulings validated against the revised key. Upheld status comes from the effective filed claim and explicit ruling, not inferred key differences. Filing time determines window eligibility; late success can still require refund. Serialize payment/ruling application on the objection and use a level-triggered paid-and-upheld sweep.

## Alternatives

Single candidate payment row cannot express multiple fees. Automatic refunds from any key difference confuse explicit adjudication. A three-owner saga adds unnecessary deadline risk.

## Consequences

Additive migration/backfill must preserve legacy keys/evidence. Ruling event needs an actual admissions consumer branch, not just an allowlist entry. Stable refund business keys deduplicate new event IDs; provider calls happen outside database transactions. Refund declines need review, never automatic re-keying.

## Scenario and invariant

Scenario 9, invariant 1. Validate answer/DROP rulings against revised keys; no refund clawback. No implemented objection/refund API or simulator is claimed.

## Validation evidence

Current admissions/simulator amount and uniqueness constraints were read. Pending: migration, allocation-hash unchanged by objection fees, duplicate filing, late payment/ruling race, timeout-after-refund-acceptance, stale lease and callback reorder tests. No scenario 9 pass or 12,000-objection throughput evidence.

[Decision index](README.md) · [Evidence ledger](validation.md)
