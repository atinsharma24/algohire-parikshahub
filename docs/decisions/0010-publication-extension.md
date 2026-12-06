# ADR 0010: Independent timed result serving

**Implemented. Scenario 12 outage and load host-verified on `e50cd50`.** Updated 6 December 2026.

## Context

Prepared results should remain readable with scoring stopped and never leak before the announced minute.

## Decision

Serving owns a database and a private, digest-verified result projection. Preparation imports all rows atomically. One SQL statement chooses the highest complete revision eligible by serving business time. Candidate reads need no upstream API, broker, S3 or cache. Publication still requires exact final-ready scoring and the latest registered key. The host driver uses a fresh project and takes assessment offline only after the complete revision stages.

## Alternatives

A per-candidate timer can expose partial populations. Live reads from assessment couple availability to scoring. Relaxing latest-key to hide a test fixture would weaken correctness.

## Consequences

Bounded to 10,000 snapshot rows, same cohort/newer-key corrections only, one host and statement snapshots rather than simultaneous worldwide receipt. Late preparation withholds; superseding recovery is not implemented. Same-key correction needs ADR 0014.

## Scenario and invariant

Scenario 12 and invariant 6. The host driver checks release at T−1ms, T and T+60s and compares complete candidate results during the outage.

## Validation evidence

The historical local run passed 16 unit and 7 native integration tests without the broker. The historical host run passed typecheck, 16 unit, 7 integration, build and retained scenarios 1/2/7/10. Preparation then failed with HTTP 409 when the latest-key guard rejected an older workflow. Socket-free script rehearsal exercised both phases and the load validator using mocked responses.

Fresh project `ph-serving-dec6-1605` on `2163c7c` passed preparation, the stop of seven Assessment processes, 24 published-lookup assertions at T and T+60s, and zero-error closed-loop `/result` load. A later regression repeated those checks with no SHA recorded. On `453b594`, only preparation was rerun before scenario 13. The `e50cd50` regression exited 0 after the outage assertions and six load stages, with 421,701 successes and zero errors on 12 warm synthetic records. [Earlier host evidence](../evidence/serving-host-verified.json) · [Final host evidence](../evidence/final-host-verified.json)

[Decision index](README.md) · [Evidence ledger](validation.md)
