# ADR 0013: Joint displayed rank and versioned stable position

Status: **Approved, not implemented**. Recorded 6 December 2026.

## Context

Merit ties on published marks, wrong count and DOB should share a displayed rank without losing unique ordering.

## Decision

Retain existing rank as unique position. Add optional jointRank using competition ranks (1,2,2,4), equal only when all three merit criteria tie. Display jointRank when available, preserve position for deterministic selection and existing snapshot validation. Introduce a versioned locale-independent code-unit comparator for DOB/ID tie ordering; preserve the old comparator for old runs.

## Alternatives

Replacing rank with a duplicate value breaks unique-position contracts. localeCompare is image/ICU dependent; numeric-looking IDs still have explicit string ordering.

## Consequences

Additive snapshot metadata must preserve existing bytes/digests and old format validation. Candidate ID distinguishes position, not displayed merit. Current implementation still uses localeCompare and unique rank only.

## Scenario and invariant

Scenario 14/18 preparation; invariant 5 reproducibility. Cutoff ties must alert rather than silently expand vacancies.

## Validation evidence

`src/scoring.ts` and tie unit fixture show existing behavior. Pending: multi-criterion ties, jointRank≤position and first-tie-position checks, cross-locale comparator fixtures, old snapshot golden digest.

[Decision index](README.md) · [Evidence ledger](validation.md)
