# ADR 0010: Independent timed result serving

Status: **Separate implemented extension; unmerged; host scenario 12 FAILED**. Recorded 6 December 2026.

## Context

Prepared results should remain readable with scoring stopped and never leak before the announced minute.

## Decision

The separately reviewed extension adds a serving owner/database and a private digest-verified snapshot projection. Preparation imports all rows atomically. One SQL statement chooses the highest complete revision eligible by serving business time. Candidate reads need no upstream API, broker, S3 or cache. Publication requires final-ready exact scoring and the latest registered key; keep this guard unchanged. This worktree does not contain that serving implementation.

## Alternatives

A per-candidate timer can expose partial populations. Live reads from assessment couple availability to scoring. Relaxing latest-key to hide a test fixture would weaken correctness.

## Consequences

Bounded to 10,000 snapshot rows, same cohort/newer-key corrections only, one host and statement snapshots rather than simultaneous worldwide receipt. Late preparation withholds; superseding recovery is not implemented. Same-key correction needs ADR 0014.

## Scenario and invariant

Scenario 12 and invariant 6; no scenario 12 pass, scoring-down pass or /result load measurement is claimed.

## Validation evidence

Read-only review of separate publication/serving source, integration tests and publication documentation. Prior native 16 unit/7 integration checks exclude broker. Later host run passed typecheck, 16 unit, 7 integration, build and retained 1/2/7/10; scenario 12 prepare failed HTTP 409 because the immutability test had committed a high answer-key version. Verify-down and load never ran. This test fix does not validate that extension.

[Decision index](README.md) · [Evidence ledger](validation.md)
