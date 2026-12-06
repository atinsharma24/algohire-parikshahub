# ADR 0011: Test isolation, operational time and evidence scope

Status: **Immutability fix implemented; database rerun blocked by sandbox**. Recorded 6 December 2026.

## Context

An immutable high-version test key committed to the scenario database caused the valid latest-key publication guard to reject the real workflow.

## Decision

Run the immutability fixture inside BEGIN/final ROLLBACK. Wrap each expected rejected UPDATE/DELETE in a savepoint, restore transaction state, and verify the original reason survives. A second connection compares count/max before, during and after: the fixture must never be externally visible. Keep production guards untouched. Business clock injection is owner-local; leases/retries use real database time. Fresh scenario namespaces preserve immutable history.

## Alternatives

Filtering magic test versions, weakening the gate or removing immutable rows is rejected. Running every check only on a fresh database without tests-then-scenarios misses pollution.

## Consequences

Runtime job tests still commit uniquely named jobs, outbox events and poison alerts across multiple pool connections; S3 tests retain a unique object. A single rollback would stop exercising committed claim/reclaim behavior. No production dependency injection/refactor or cleanup deletion is introduced at freeze. Use an isolated namespace, and do not interpret those poison alerts as operational failures. Count/max comparisons assume no concurrent real key registrations during the test. Already polluted databases remain polluted; use a fresh namespace for new proof.

## Scenario and invariant

Protects scenario 12 prerequisites and immutability negative controls. Scenarios 4/11 fault redemonstration and 16 need fresh namespaces; key 16 also correctly blocks later v2 publication in that namespace.

## Validation evidence

`tests/integration/immutability.test.ts`, `tests/integration/runtime.test.ts`, `src/runtime-api.ts`, `src/jobs.ts`, `scripts/native-verify.ts`. Current typecheck and 15 socket-free tests pass; npm test and native harness fail on listen EPERM before completion. See current validation record; new PostgreSQL regression has not run.

[Decision index](README.md) · [Evidence ledger](validation.md)
