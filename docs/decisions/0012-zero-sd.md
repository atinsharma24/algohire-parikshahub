# ADR 0012: Versioned zero-SD policy and anomaly alert

Status: **Existing mapping implemented; anomaly alert approved, not implemented**. Recorded 6 December 2026.

## Context

A zero-variance shift has an undefined z-score and should be visible to operators.

## Decision

Keep the existing population-v1-zero-to-overall-mean mapping. Add a nonblocking versioned anomaly record/event identifying zero-SD shifts and overall degeneracy, combining affected shifts in one alert per normalization job. Any exact-rounding change requires a new rule ID and preserved v1 behavior; it is not part of this change.

## Alternatives

Reject divide-by-zero and silently omitting a shift. Blocking every zero-SD cohort would change the approved policy.

## Consequences

Current round2 uses binary doubles plus EPSILON; it does not establish exact decimal half-away behavior for every boundary (for example 100.005). No alert implementation or arithmetic correction is claimed.

## Scenario and invariant

Scenario 10, mark lineage invariant 5; zero SD maps to overall mean and does not itself block release.

## Validation evidence

`src/scoring.ts` and its hand-calculation unit test cover current mapping. Pending tests: golden v1 digest, exactly one alert listing all affected shifts, and a separately versioned decimal-boundary fixture if arithmetic changes.

[Decision index](README.md) · [Evidence ledger](validation.md)
