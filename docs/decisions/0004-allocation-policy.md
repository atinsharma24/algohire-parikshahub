# ADR 0004: Versioned complete matching and free-first search

Status: **Implemented**. Recorded 6 December 2026.

## Context

Greedy preference assignment can reject a feasible accessibility-constrained cohort. Determinism must preserve old policy output.

## Decision

Free-first scans all compatible bucket choices for room before expanding any
occupants. During one search memberships never change; expansion before finding a
free choice affects only discarded search bookkeeping. Full buckets stay full.
The frozen baseline reference in `tests/reference/allocation-v1.ts` and 2,000 seeded
contended fixtures assert exact v1 assignments or the same infeasibility. This gate
passed before enabling v2.

New plans use `complete-canonical-augment-v2`: full-bucket occupants enter the BFS in
descending canonical applicant order, including ID ties. Concrete seats still go to
bucket members in ascending applicant order. Existing active v1 runs explicitly use
their stored policy for verification and allocation reruns; they are never upgraded.
Unknown policies fail rather than silently falling back.

Counterexample: plain seats N×2, S×1; A then B prefer N/S/E; C prefers N/E/W.
V1 moves A to S. V2 moves B to S and keeps A and C in N. Latest-first protects the
earlier applicant on this path; it does not globally optimize the preference vector.
A frozen reference plus seeded regressions checks determinism, and independent
individual-seat exhaustive oracles check feasibility and maximum cardinality.

Alternatives: keep v1 insertion-order traversal (rejected for new runs because of
this counterexample); constrained-first greedy (can falsely reject feasible cohorts);
rank-maximal matching or minimum total rank cost (can sacrifice earlier applicants).
D-lex, exact lexicographic preference minimization in applicant order among complete
matchings, is an approved **deferred future alternative**, not implemented. It would
need an exact alternating residual path/cycle refinement, its own exhaustive rank
vector oracle and contended benchmark. V2 is not a substitute claim for D-lex.


## Alternatives

Constrained-first greedy, rank-maximal and total-rank minimization have different completeness/fairness tradeoffs. D-lex is explicitly deferred, not a property of v2.

## Consequences

Explicit centre/shift slots encode capacity and reserved scribe resources. Bucket matching avoids a candidate-by-seat edge matrix; contention can still be expensive. No shift balancing or 900k guarantee.

## Scenario and invariant

Scenario 2; invariants 2/3. V2 changes a contested assignment intentionally while stored v1 stays v1.

## Validation evidence

`src/domain.ts`, `tests/reference/allocation-v1.ts`, `tests/allocation-policy.test.ts`, `tests/domain.test.ts`; 2,000 v1 equivalence fixtures, 2,000 v2 reorder fixtures and independent feasibility oracles. See allocation-final.json via ledger.

[Decision index](README.md) · [Evidence ledger](validation.md)
