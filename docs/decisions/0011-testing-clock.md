# ADR 0011: Test isolation, operational time and evidence scope

Status: **Implemented; host suites then scenario 12 passed in one fresh project**. Recorded 6 December 2026; status updated for the `e50cd50` release.

## Context

An immutable high-version test key committed to the scenario database caused the valid latest-key publication guard to reject the real workflow.

## Decision

Run the immutability fixture inside BEGIN/final ROLLBACK. Wrap each expected rejected UPDATE/DELETE in a savepoint, restore transaction state, and verify the original reason survives. A second connection compares count/max before, during and after: the fixture must never be externally visible. Keep production guards untouched. Business clock injection is owner-local, and leases and retries use real database time. Serving rejects clock rewind, including early unfreeze. The host driver uses a fresh project and runs integration tests before the scenarios in that project.

## Alternatives

Filtering magic test versions, weakening the gate or removing immutable rows is rejected. Running every check only on a fresh database without tests-then-scenarios misses pollution.

## Consequences

Runtime job tests still commit uniquely named jobs, outbox events and poison alerts across multiple pool connections; S3 tests retain a unique object. A single rollback would stop exercising committed claim/reclaim behavior. No production dependency injection/refactor or cleanup deletion is introduced at freeze. Use an isolated namespace, and do not interpret those poison alerts as operational failures. Count/max comparisons assume no concurrent real key registrations during the test. Already polluted databases remain polluted; use a fresh namespace for new proof.

## Scenario and invariant

Protects scenario 12 prerequisites and immutability negative controls. Scenarios 4/11 fault redemonstration and 16 need fresh namespaces; key 16 also correctly blocks later v2 publication in that namespace.

## Validation evidence

`tests/integration/immutability.test.ts`, `tests/integration/runtime.test.ts`, `src/runtime-api.ts`, `src/jobs.ts`, `scripts/native-verify.ts`. The integration suite retains the second-connection rollback check and adds a separate test that an unscored newer key blocks publication. After an earlier sandbox listener failure, the `2163c7c` host run passed 7 integration tests with 3 skips before scenario 12 preparation. The `e50cd50` host run passed 24/28 integration tests with 4 skips and completed scenario 12 preparation, outage checks and load in the same project. [Earlier host evidence](../evidence/serving-host-verified.json) · [Final host evidence](../evidence/final-host-verified.json)

[Decision index](README.md) · [Evidence ledger](validation.md)
