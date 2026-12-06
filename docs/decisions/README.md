# Architecture decisions

This index describes this allocation worktree at `e24cef9` plus the reviewed test/documentation diff. **Implemented** means source exists, not that every scenario passed. **Approved, not implemented** is roadmap only. The serving implementation is a separate unmerged extension; scenario 12 failed host preparation. No feature implementation is authorized by this index.

Feature freeze: **6 December 2026, 20:00 IST**. Official deadline: **23:59 IST**. Prioritize verified Minimum behavior before further features.

| ADR | Decision | Status |
|---|---|---|
| [0001](0001-service-boundaries.md) | Owner services and deployment boundaries | Implemented |
| [0002](0002-events.md) | RabbitMQ and transactional outbox/inbox | Implemented |
| [0003](0003-jobs.md) | PostgreSQL leased job ledger | Implemented |
| [0004](0004-allocation-policy.md) | Versioned complete matching and free-first search | Implemented |
| [0005](0005-allocation-shortfalls.md) | Stage initial shortfalls and version canonical input | Implemented |
| [0006](0006-allocation-verification.md) | Durable allocation recomputation and tamper detection | Implemented |
| [0007](0007-payments.md) | Monotonic fee evidence and reconciliation | Implemented baseline; extensions approved, not implemented |
| [0008](0008-storage-privacy.md) | Private S3 objects and disposable Redis cache | Implemented local boundary |
| [0009](0009-scans-scoring.md) | Resumable scans and immutable scoring barrier | Implemented baseline with known limits |
| [0010](0010-publication-extension.md) | Independent timed result serving | Separate implemented extension; unmerged; host scenario 12 FAILED |
| [0011](0011-testing-clock.md) | Test isolation, operational time and evidence scope | Immutability fix implemented; database rerun blocked by sandbox |
| [0012](0012-zero-sd.md) | Versioned zero-SD policy and anomaly alert | Existing mapping implemented; anomaly alert approved, not implemented |
| [0013](0013-joint-rank.md) | Joint displayed rank and versioned stable position | Approved, not implemented |
| [0014](0014-normalization-corrections.md) | Additive same-key correction tiers A, B and C | Approved roadmap, not implemented |
| [0015](0015-reconstruction.md) | Historical reconstruction with trace and hash verification | Approved, not implemented |
| [0016](0016-financial-obligations.md) | Financial obligations and explicit assessment rulings | Approved, not implemented |
| [0017](0017-duplicate-capture.md) | Duplicate capture detection and compensation | Approved, not implemented |
| [0018](0018-notifications.md) | Receipt-based notification fallback | Approved roadmap, not implemented |
| [0019](0019-credentials-authority.md) | Credentials authority, QR process and revocation fence | Approved, not implemented beyond current authority |
| [0020](0020-cancellation.md) | Same-shift cancellation phase 1 and separate phase 2 | Approved, not implemented |
| [0021](0021-superseding-schedules.md) | Immutable recovery after a missed publication minute | Approved, not implemented |
| [0022](0022-late-sheets-attendance.md) | Whole-image fallback, late sheets and attendance finality | Whole-image fallback implemented; late-sheet/attendance roadmap approved, not implemented |

[Validation ledger and integration limits](validation.md) separates historical host baseline, allocation-native results and the current sandbox-limited checks. [Solution](../solution.md) retains the scenario matrix; [allocation compatibility link](../allocation-decisions.md) preserves the previous entry point.

D-lex is an explicitly **deferred future alternative**, described in ADR 0004; v2 does not claim lexicographic optimality. Approved roadmap descriptions do not authorize account settings, channel policy changes or external sends.
