# ADR 0014: Additive same-key correction tiers A, B and C

Status: **Approved roadmap, not implemented**. Recorded 6 December 2026.

## Context

One workflow per key and one normalization per workflow currently prevent an honest same-key normalization correction; the separate serving extension also requires newer keys.

## Decision

Tier A adds immutable normalization requests/runs versioned independently of the key; backfill version 1 without altering hashes. Recompute all shifts, retain rule/spec/parameters and changed-shift metadata, publish a new reasoned revision, and durably wait for predecessors without burning retries. Tier B adds versioned vacancy/selection policy, stable position-based assignment, joint-rank cutoff alerts, candidate history and department full lists/diffs. Tier C adds department-scoped durable ordered delivery, gated by serving release time, freshly signed per attempt, stable event IDs and receiver deduplication. Retry beyond a one-day outage with a documented horizon/escalation and authenticated catch-up feed.

## Alternatives

A fake identical-content key misstates lineage. Patching just a shift fails when raw data changes overall statistics. Generic five-attempt jobs cannot cover a day-long outage.

## Consequences

Tier A alone does not satisfy scenario 14. Full scenario needs B/C and notification evidence. Future migration numbers must be coordinated; authoritative UPDATE/DELETE/TRUNCATE guards and old-format compatibility need verification. A 72-hour delivery horizon is a design proposal requiring operational confirmation, not an implemented promise.

## Scenario and invariant

Scenario 14, invariants 5/6/7; no early department delivery, no silent published mutation, ordered replay after outage. Selection QR revocation remains a separate gap.

## Validation evidence

Current assessment uniqueness and separate serving constraints were read, not changed. Pending: golden-v1 migration, same-key v2 API/lineage, parameter/data defect math fixtures, rev2-before-rev1 wait, T−1/T release, 24-hour outage, ack-loss, fresh signature and catch-up tests. No scenario 14 execution evidence exists.

[Decision index](README.md) · [Evidence ledger](validation.md)
