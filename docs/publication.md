# Independent result publication: separate extension status

**Separate unmerged extension; not implemented in this allocation worktree. Host scenario 12 FAILED at preparation.**

The reviewed extension adds a serving owner, immutable content-addressed result snapshots, atomic full-cohort projection and a statement-time release gate independent of scoring. Its design and limits are summarized in [ADR 0010](decisions/0010-publication-extension.md). This status page does not import its implementation or claim its APIs are available here.

Historical native checks (16 unit/7 integration, no broker) and later host checks (typecheck, 16 unit/7 integration, build and retained scenarios 1/2/7/10) passed. Host scenario 12 prepare then returned **HTTP 409: latest registered key must be final**. The immutability test had committed an extremely high key version; the production guard behaved correctly. Verify-down and `/result` load never executed. No result throughput or scenario 12 pass exists.

This worktree fixes only the test pollution source, using rollback/savepoints and a second-connection count/max regression. That regression could not run under current socket restrictions. It cannot remove existing immutable fixture rows. A fresh isolated namespace and supervisor integration are required before rerunning scenario 12. Keep the latest-key guard unchanged; never remove history or reset existing volumes for a green result.

Known extension limits: 10,000-row bound; same-cohort/newer-key corrections; no HA; no recovery after a missed minute; predecessor projection wait consumes retries. [Same-key correction tiers](decisions/0014-normalization-corrections.md), [superseding schedules](decisions/0021-superseding-schedules.md) and [reconstruction](decisions/0015-reconstruction.md) are approved roadmap only. [Validation ledger](decisions/validation.md).
