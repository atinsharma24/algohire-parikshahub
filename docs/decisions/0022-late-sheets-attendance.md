# ADR 0022: Whole-image fallback, late sheets and attendance finality

Status: **Whole-image fallback implemented; late-sheet/attendance roadmap approved, not implemented**. Recorded 6 December 2026.

## Context

Intermittent uploads and offline attendance must not silently lose a sheet or change a frozen/published cohort.

## Decision

Retain current bounded whole-image PUT/hash/receipt protocol; byte-offset resume is deferred pending measured need. Future acceptance must allow a previously missing sheet already in the frozen expected roster, with durable rejection/conflict trace for other identities. Wait durably for missing/not-yet-ingested sheets without exhausting attempts; keep quarantine visible. Version attendance per centre/shift source sequence, finalize only with contiguous 1..N and explicit status for every identity. Freeze workflow from final attendance; explicit absent-with-sheet gets a durable flag and is not scored. Hold unknown/conflicting cases; normalization waits for every expected sheet. Post-freeze changes require a new reasoned workflow/revision.

## Alternatives

Last-arrival attendance can undo a newer source correction. A final marker with sequence gaps is not final. Dropping a missing candidate from the denominator silently biases results. Refactoring to byte chunks at freeze risks the existing Minimum path.

## Consequences

Current upload freeze rejects missing identities after workflow creation, and demo attendance is assumed present. These remain known limitations. Whole-image retries can be poor on slow unstable links; bandwidth/image-size estimates are assumptions, not measurements. No within-image resume or literal mid-body-abort proof is claimed.

## Scenario and invariant

Scenarios 7/8/15/16, invariants 4–6. Preserve accepted bytes and published history; no absent sheet may enter a future attendance-final scoring cohort.

## Validation evidence

`src/assessment.ts` and historical scenario 7 prove whole-image receipt resume only. Pending: socket abort/truncated hash retry, late required sheet after workflow freeze, waiting job budget, final marker with gap, out-of-order correction, absent-sheet in both arrival orders and published-cohort immutability. Scenario 15 remains unimplemented.

[Decision index](README.md) · [Evidence ledger](validation.md)
