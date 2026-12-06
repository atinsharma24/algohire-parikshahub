# ADR 0015: Historical reconstruction with trace and hash verification

Status: **Approved, not implemented**. Recorded 6 December 2026.

## Context

Retaining calculations alone does not prove a deleted merit read model can be reconstructed exactly.

## Decision

Rebuild a derived merit table from immutable score/cohort history using each recorded rule and comparator version. Compare normalization and publication hashes, recording each step under the original trace. If implementation drift prevents recomputation, explicitly alert and use retained versioned parameters/results as a labeled fallback; never silently repair history. Preserve old algorithm implementations and strengthen authoritative history against owner TRUNCATE.

## Alternatives

Re-serializing stored results is only a fallback, not independent recomputation. Re-running the latest algorithm can change historical output.

## Consequences

Needs ADRs 0013/0014 version metadata and an explicit rebuild interface. Existing lease-expiry JobDead emission uses the job ID as trace and must be corrected in future work. Hash match proves byte identity for retained inputs, not real-world input accuracy.

## Scenario and invariant

Scenario 18 and invariant 5; rebuild derived rows, preserve authoritative records.

## Validation evidence

Current immutable scores/normalizations and separate snapshot builder were read. Pending: delete only disposable test projection, replay/rebuild identical hash, drift alert/fallback, trace continuity and TRUNCATE rejection. No reconstruction pass exists.

[Decision index](README.md) · [Evidence ledger](validation.md)
