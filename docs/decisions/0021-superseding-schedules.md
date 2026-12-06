# ADR 0021: Immutable recovery after a missed publication minute

Status: **Approved, not implemented**. Recorded 6 December 2026.

## Context

The separate serving extension withholds late preparation but cannot recover an immutable missed schedule.

## Decision

Serving, the release authority, should accept an immutable numbered superseding schedule with reason under the same serialization boundary as staging. Record/alert a miss rather than silently publishing late. Require received but unstaged revision, current predecessor and future whole-minute time. Accepting the new schedule precedes any new public announcement. Preserve original snapshot bytes/hash and all schedule history.

## Alternatives

Editing the original minute hides history. Rescheduling only upstream can race a serving commit. Rebuilding snapshot bytes merely to reschedule conflicts with late original events.

## Consequences

Needs an additive schedule chain and idempotent resume job; staged/already released revisions cannot be postponed by this path. Never delete schedules or move clocks backwards. Current separate extension has none of this recovery.

## Scenario and invariant

Invariant 6 and scenario 12 recovery; superseding a missed schedule must expose no rows before the new minute.

## Validation evidence

Read-only separate serving late-preparation check and immutable schedule were reviewed. Pending: miss at T+1, all unpublished at T2−1ms/all visible at T2, stale predecessor conflict, original-event replay, staging-vs-supersede race and unchanged snapshot digest.

[Decision index](README.md) · [Evidence ledger](validation.md)
