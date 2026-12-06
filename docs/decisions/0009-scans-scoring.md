# ADR 0009: Resumable scans and immutable scoring barrier

Status: **Implemented baseline with known limits**. Recorded 6 December 2026.

## Context

Session retries, duplicate hubs and revised keys must preserve sheet identity and mark lineage.

## Decision

Logical sheet identity is board-issued candidate/shift, independent of session/hub. SHA256 binds bytes; identical identities/hashes get durable receipts, conflicting content gets 409 and a conflict row. Resume at whole-image boundaries. Quarter marks use correct +4, wrong −1, blank 0, dropped +4; multiple accepted alternatives are valid. Keys/scores reject row UPDATE/DELETE. Freeze exact roster identities from AllocationClosed count/digest, score each sheet once per workflow, then require exact identities and key version before normalization.

## Alternatives

Deduplicating only filenames/hubs loses cross-hub identity. Count-only completion can hide a missing identity. Partial normalization would bias statistics.

## Consequences

PGM extraction is a simulator, not OMR. Quarantine blocks the required-sheet barrier while unrelated work continues. Current freeze rejects a previously missing sheet once any workflow exists; missing score jobs exhaust retries. Late-sheet and attendance repair remain roadmap ADR 0022. Row triggers alone do not protect TRUNCATE by an owner.

## Scenario and invariant

Scenarios 7/10/11/16; invariants 4–6 within the supported upload-before-workflow sequence.

## Validation evidence

`src/assessment.ts`, `src/scoring.ts`, assessment/0003 and 0004, `tests/scoring.test.ts`, `scripts/scenario.ts`; historical host scenarios 7/10/11 pass. Mid-body abort and scenario 16 live proof remain pending.

[Decision index](README.md) · [Evidence ledger](validation.md)
