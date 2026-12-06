# Local operations and evidence

Zero incremental expenditure: all dependencies, databases, RabbitMQ, Redis and object storage run locally. No cloud deployment, paid API, purchases, billing changes or external messages. Local CPU/RAM/disk still have a resource cost. Public URL is waived. Never delete volumes or change host/account settings for a test.

## Verified commands

Baseline `7a614c5`: supervisor host verification exit 0, typecheck, 13 unit tests, four integration tests, build, and scaled scenarios 1/2/4/7/10/11 PASS. Raw logs remain outside Git; [sanitized record](evidence/baseline-7a614c5.json) contains source SHA-256. Historical sandbox failures remain in CHECKPOINT.md and are not the current baseline status.

The portless `e50cd50` regression exited 0 after typecheck, unit and integration suites, build, scenarios 1/2/4/7/10/11 and the scenario 12 outage/load gate. Four isolated integration tests were skipped. Separate projects passed scenarios 5/7/16 on `04243b7` and scenario 13 on `453b594`. The full `da75601` regression subsequently passed, with 409,333 successful result lookups, zero errors and peak 9,343/s at concurrency 25. Isolated native checks passed 20 tests. [Latest evidence](evidence/latest-host-verified.json). Final UI polish passed focused checks; populated browser flows remain unverified. [Host procedure](publication.md) · [Current checks](decisions/validation.md)

## Scaling and limits

The result-day demand averages about 556 lookups/s (2 million/hour). Serving reads indexed, immutable candidate projections from its own database and clock. The API and projection worker scale separately from the scoring workers. The host driver verifies release at T−1ms, T and T+60s, then measures authenticated `/result` during the Assessment outage. On `e50cd50`, 12 warm rows on one shared host served 421,701 requests with zero errors. Across concurrency 1–200, the measured range was 1,994–8,936 successful RPS, with p95 up to 35.72 ms. Production saturation remains unmeasured. Each publication snapshot is capped at 10,000 rows. [Host evidence](evidence/final-host-verified.json)

Cards at 900k/48h average about 5.2 downloads/s. Peak demand is unspecified. PDF generation is bounded by CPU and object writes. Redis caches immutable artifact bytes after owner authorization and active-version checks. Cache failure falls back to S3, and the job ledger remains in PostgreSQL. The `e50cd50` benchmark logged 425,966 successes across status and PDF reads, with zero errors and PDF throughput up to 14.41 MB/s. Each timed PDF was digest-checked. The benchmark reused 12 warm synthetic candidates. [Host evidence](evidence/card-load-host-verified.json)

Allocation uses capability buckets and augmenting paths. Typical fixtures avoid a candidate-by-seat matrix, but worst-case repair can still be expensive; no 900k performance claim. Allocation stages infeasible plans and atomically activates a complete cohort, but plans and writes in one job transaction; scaled cohorts only. A production version needs chunked writes and a measured larger-cohort planner.

Scoring is one job per sheet/version with an immutable completion row. More score workers fill independent gaps. Normalization is a full frozen-population step and currently runs in memory. Production 900k ×150 questions is 135 million question evaluations per full pass; use bounded chunks and database-backed statistics before claiming that scale. Keep unresolved required sheets in the barrier.

Notification demand would be 500 delivered candidates/s. Delivery is SMS-first with receipt-based WhatsApp fallback against local simulators only. At 100/s, SMS alone takes at least 150 minutes for 900k, before loss. Capacity-aware parallel overflow is deferred, and no 900k notification SLA is claimed. The live proof covers 12 candidates on `453b594`. [Notifications](notifications.md) Department workflows are not implemented, and no account channels are changed.

## Recovery and monitoring

Use owner `/admin/jobs` for queue depth, attempt count, dead jobs, alerts and durable fault hits; owner `/admin/state` for domain snapshots; logs include trace IDs. Monitor oldest pending job/outbox age, dead queue growth, blocked workflows, S3 failures and lease recovery rate. These are exposed raw diagnostics, not a finished alerting dashboard.

Restart one worker with `docker compose restart card-worker`. Multiple replicas claim with SKIP LOCKED. For a synchronized fault demonstration use the scenario runner rather than an unsynchronized random kill. Completed jobs and old scores remain immutable/idempotent. Retry a blocked workflow through its resume endpoint only after the underlying required data issue has been resolved; human correction UI is still absent.

For exhausted card jobs, resolve the underlying storage/service failure, then call Credentials `POST /admin/cards/<candidateId>/reprint` with `Authorization: Bearer <ADMIN_TOKEN>` and a fresh UUID `Idempotency-Key`. No request body or new photograph is needed. Retain the returned `{cardId, version}` and reuse the same key if the response is lost: duplicates return that receipt without additional jobs. A different key requests another version. The operation queues priority 0 using the latest requested seat/photo; it never revives a withdrawn seat (409). Key reuse across photo and reprint operations also returns 409. Missing/invalid administrator credentials, including candidate tokens, return 401.

Poll the candidate's authenticated `/card` and check both QR APIs after completion. A valid predecessor stays valid until an atomic reprint swap; cards already revoked by photo acceptance remain invalid throughout recovery. Inspect `/admin/jobs` for the new urgent job and retained dead-job history. Recovery preserves old attempts and enforces lease and version fencing. Administrator recovery passed the isolated native PostgreSQL/S3 suite. Scenario 5 has separate host evidence, and the `e50cd50` regression skipped the isolated Credentials test. [Credentials verification](decisions/0019-credentials-authority.md)

Migrations take an owner advisory lock and checksum prior files; changed historical migrations fail closed. Seed is idempotent. PostgreSQL databases/roles forbid cross-owner connections. API/worker processes run under their owner role, not the Postgres superuser. Local fixtures are public demo credentials.

S3rver is a local filesystem S3 subset with a mandatory signed-request gate. No host storage port is published. Accepted bytes are content-addressed or version/attempt addressed. Object orphans are retained; garbage collection is intentionally absent. A single host and its volumes do not provide disaster recovery. Backup/restore and actual disk-loss durability have not been exercised.

## Cost model

The local assessment incurred **$0 in purchased infrastructure and API fees**. An illustrative 900,000-candidate exam-cycle budget is about **$13.4k** under the placeholder assumptions below. These are rough planning rates in USD. Actual rates and sizing would depend on vendor contracts, retention, availability and measured peak traffic.

| Cost component | Illustrative assumption | Estimate |
|---|---|---:|
| API and worker compute | 2,000 instance-hours × $0.10 | $200 |
| PostgreSQL replicas/backups, broker and cache | One month budgeted at $1,000 | $1,000 |
| Object retention, requests and egress | 2,000 GB-month × $0.03 + 3 million requests × $0.50/million + 1,500 GB × $0.10 | $211.50 |
| SMS and fallback sends | 900,000 SMS × $0.012 + 30,000 WhatsApp sends × $0.04 | $12,000 |

This assumes one SMS attempt per candidate and an illustrative 3.3% fallback volume. Scan volume, PDF downloads and retention drive storage and egress. Repeat attempts, extra exam cycles, taxes and labor would change the estimate. The scenario budget makes no delivery SLA assumption.


Pure planner measurement (not end-to-end): the recorded 10,000-candidate feasible fixture completed in 18.518 ms, approximately 540,016 candidates/s, with reported heap use 17,677,240 bytes. See `docs/evidence/allocation-benchmark.json`. It is one friendly fixture on this host, not a 900k benchmark or a result-day capacity estimate.

## Final frozen-source measurement

The final `c94f6c5` host regression passed, including the 24 result assertions with seven Assessment processes stopped. The six 10-second closed-loop stages on 12 warm synthetic candidates produced 473,732 successful result requests, zero errors and peak 9,677 successful requests/s. The older card benchmark remains a warm ready-card measurement on `e50cd50`, not a test of concurrent bulk generation. [Final measured evidence](evidence/frozen-release-verified.json). No production capacity or SLA is claimed.
