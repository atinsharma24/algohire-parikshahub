# Architecture decisions

The portless host regression and separate card benchmark passed on `e50cd50`. The `da75601` combined regression and isolated native verification also passed; UI-only polish `f85f3fd` passed focused checks and build. Populated browser flows remain unverified. Host evidence across checkpoints covers 5/5 Minimum and 5/7 additional Strong scenarios. [Validation ledger](validation.md#release-status)

Feature freeze: **6 December 2026, 20:00 IST**. Official deadline: **23:59 IST**. Prioritize verified Minimum behavior before further features.

| ADR | Decision | Status |
|---|---|---|
| [0001](0001-service-boundaries.md) | Owner services and deployment boundaries | Implemented. Serving outage isolation host-verified on `e50cd50` |
| [0002](0002-events.md) | RabbitMQ and transactional outbox/inbox | Implemented; broker publication and notice paths host-verified |
| [0003](0003-jobs.md) | PostgreSQL leased job ledger | Implemented; crash/lease recovery host-verified |
| [0004](0004-allocation-policy.md) | Versioned complete matching and free-first search | Implemented |
| [0005](0005-allocation-shortfalls.md) | Stage initial shortfalls and version canonical input | Implemented |
| [0006](0006-allocation-verification.md) | Durable allocation recomputation and tamper detection | Implemented. Host `matches:true` on `e50cd50` |
| [0007](0007-payments.md) | Monotonic fee evidence and reconciliation | Implemented baseline; extensions approved, not implemented |
| [0008](0008-storage-privacy.md) | Private S3 objects and disposable Redis cache | Implemented local boundary |
| [0009](0009-scans-scoring.md) | Resumable scans and immutable scoring barrier | Implemented; scenarios 7/10/11/16 host-verified, with known limits |
| [0010](0010-publication-extension.md) | Independent timed result serving | Implemented. Outage and load host-verified on `e50cd50`. Snapshot cap of 10,000 rows |
| [0011](0011-testing-clock.md) | Test isolation, operational time and evidence scope | Implemented; host suites ran before scenario 12 without key pollution |
| [0012](0012-zero-sd.md) | Versioned zero-SD policy and anomaly alert | Existing mapping implemented; anomaly alert approved, not implemented |
| [0013](0013-joint-rank.md) | Joint displayed rank and versioned stable position | Approved, not implemented |
| [0014](0014-normalization-corrections.md) | Additive same-key correction tiers A, B and C | Approved roadmap, not implemented |
| [0015](0015-reconstruction.md) | Historical reconstruction with trace and hash verification | Approved, not implemented |
| [0016](0016-financial-obligations.md) | Financial obligations and explicit assessment rulings | Approved, not implemented |
| [0017](0017-duplicate-capture.md) | Duplicate capture detection and compensation | Approved, not implemented |
| [0018](0018-notifications.md) | Receipt-based notification fallback | Local simulator slice; scenario 13 live PASS on `453b594` (12 candidates); no 900k SLA |
| [0019](0019-credentials-authority.md) | Credentials authority, QR process and revocation fence | Scenario 5 host PASS on `04243b7`; administrator recovery native PASS |
| [0020](0020-cancellation.md) | Same-shift cancellation phase 1 and separate phase 2 | Approved, not implemented |
| [0021](0021-superseding-schedules.md) | Immutable recovery after a missed publication minute | Approved, not implemented |
| [0022](0022-late-sheets-attendance.md) | Whole-image fallback, late sheets and attendance finality | Whole-image resume and late-sheet recovery implemented (scenario 7 host PASS); attendance finality not implemented |

[Validation ledger and integration limits](validation.md) separates the historical host baseline, allocation-native results, later host proofs and checks that remain open. [Solution](../solution.md) retains the scenario matrix; [allocation compatibility link](../allocation-decisions.md) preserves the previous entry point.

D-lex is an explicitly **deferred future alternative**, described in ADR 0004; v2 does not claim lexicographic optimality. Approved roadmap descriptions do not authorize account settings, channel policy changes or external sends.
