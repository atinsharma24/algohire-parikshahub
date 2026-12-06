# ADR 0009: Resumable scans and immutable scoring barrier

Status: **Implemented baseline with known limits**. Recorded 6 December 2026.

## Context

Session retries, duplicate hubs and revised keys must preserve sheet identity and mark lineage.

## Decision

Logical sheet identity is board-issued candidate/shift, independent of session/hub. SHA256 binds bytes; identical identities/hashes get durable receipts, conflicting content gets 409 and a conflict row. Resume at whole-image boundaries. Quarter marks use correct +4, wrong −1, blank 0, dropped +4; multiple accepted alternatives are valid. Keys/scores reject row UPDATE/DELETE. Freeze exact roster identities from AllocationClosed count/digest, score each sheet once per workflow, then require exact identities and key version before normalization.

## Alternatives

Deduplicating only filenames/hubs loses cross-hub identity. Count-only completion can hide a missing identity. Partial normalization would bias statistics.

## Consequences

PGM extraction is a simulator, not OMR. Quarantine blocks the required-sheet barrier while unrelated work continues. Late first captures of expected sheets are accepted after freeze, and missing score jobs defer without consuming retries (ADR 0022). Attendance finality remains roadmap. Row triggers alone do not protect TRUNCATE by an owner.

## Scenario and invariant

Scenarios 7/10/11/16; invariants 4–6 within the supported upload-before-workflow sequence.

## Validation evidence

`src/assessment.ts`, `src/scoring.ts`, assessment/0003 and 0004, `tests/scoring.test.ts` and `scripts/scenario.ts` cover this flow. Scenarios 7, 10 and 11 passed on `e50cd50`. Scenario 7 aborts after 30 of 60 bytes, then checks a 422 short body and retries the whole image. Scenario 16 passed on `04243b7` with one quarantined sheet, 11 scored and the workflow blocked. [Final host evidence](../evidence/final-host-verified.json) · [Separate scenario gates](../evidence/strong-scenario-gates.json)

[Decision index](README.md) · [Evidence ledger](validation.md)
