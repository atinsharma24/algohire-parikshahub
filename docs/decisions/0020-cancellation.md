# ADR 0020: Same-shift cancellation phase 1 and separate phase 2

Status: **Approved, not implemented**. Recorded 6 December 2026.

## Context

A centre withdrawal must not turn into a new global allocation that moves unaffected applicants.

## Decision

Approved phase 1 freezes every unaffected assignment and replans only displaced
applicants against free, active compatible slots **in each displaced applicant's
original shift**. A failed repair is staged with a per-shift shortfall report. The
base allocation plus a cancellation log replayed in sequence order defines reruns;
a fresh global solve would violate frozen-unaffected behavior. Future verification
must replay that log. None of this cancellation workflow is implemented here.

Future credentials integration needs a versioned SeatReassigned event addressed to
credentials, immediate old-card/QR invalidation at the revision fence, card reissue
and a deduplicated notification intent. It must not emit another AllocationClosed
manifest or change assessment roster shifts. Cancellation partial activation needs
its own explicit policy and authorization; the initial allocator never does it.
No scoring, serving, QR or cancellation implementation is changed by this branch.

Separate deferred phase 2 minimizes unplaced displaced applicants, then externally
visible moves of unaffected applicants, shift changes, preference degradation, and
finally protects earlier applicants with stable tie-breaks. A capability-seat change
inside the same centre/shift is externally invisible while cards omit seat numbers.
Example limitation of phase 1: an unaffected plain applicant occupies the only ground
seat; a plain seat is free at the same site/shift, and a displaced ground-needing
applicant cannot fit. Freezing the unaffected applicant produces a shortfall; a
same-site capability move could repair it. Exact min-cost residual flow, or a bounded
same-site/single-hop repair with explicitly weaker guarantees, belongs on a separate
future branch with independent oracles. No phase 2 optimality is claimed.


Credentials owns card generations; seat changes carry a separate seatRevision (ADR 0019), rather than a shared card-input counter. Invalidation remains pending until credentials commits/acknowledges it.

## Alternatives

Global re-solve disturbs unaffected assignments. Moving candidates across shifts changes papers/rosters. Phase 2 is a separately authorized implementation with explicitly different repair guarantees.

## Consequences

Keep base plan plus ordered cancellation history for deterministic verification; current verifier does not replay this. Notification intent deduplication is future work. No initial or cancellation partial activation authorization is implied.

## Scenario and invariant

Scenario 3, invariants 2/3/8/9; freeze every unaffected assignment and preserve displaced candidates’ original shifts in phase 1.

## Validation evidence

Only the initial planner and verifier exist. Pending: same-shift shortfall, frozen-others oracle, duplicate/reordered cancellation, replay digest, QR reissue and notification proofs. Phase 2 needs independent disruption-cost oracles; no optimality claim.

[Decision index](README.md) · [Evidence ledger](validation.md)
