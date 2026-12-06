# ADR 0010: Independent timed result serving

Status: **Integrated; fresh-project host verification pending**. Recorded 6 December 2026.

## Context

Prepared results should remain readable with scoring stopped and never leak before the announced minute.

## Decision

Serving owns a database and a private, digest-verified result projection. Preparation imports all rows atomically. One SQL statement chooses the highest complete revision eligible by serving business time. Candidate reads need no upstream API, broker, S3 or cache. Publication still requires exact final-ready scoring and the latest registered key. The host driver uses a fresh project and takes assessment offline only after the complete revision stages.

## Alternatives

A per-candidate timer can expose partial populations. Live reads from assessment couple availability to scoring. Relaxing latest-key to hide a test fixture would weaken correctness.

## Consequences

Bounded to 10,000 snapshot rows, same cohort/newer-key corrections only, one host and statement snapshots rather than simultaneous worldwide receipt. Late preparation withholds; superseding recovery is not implemented. Same-key correction needs ADR 0014.

## Scenario and invariant

Scenario 12 and invariant 6. The host driver checks release at T−1ms, T and T+60s and compares complete candidate results during the outage. Host release, scoring-down and load evidence are pending.

## Validation evidence

The historical local run passed 16 unit and 7 native integration tests without the broker. The historical host run passed typecheck, 16 unit, 7 integration, build and retained scenarios 1/2/7/10. Preparation then failed with HTTP 409 when the latest-key guard rejected an older workflow. The merged runtime and added guard test await PostgreSQL execution. Socket-free script rehearsal exercised both phases and the load validator using mocked responses. [Validation ledger](validation.md)

[Decision index](README.md) · [Evidence ledger](validation.md)
