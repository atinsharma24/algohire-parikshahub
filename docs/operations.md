# Local operations and evidence

Zero incremental expenditure: all dependencies, databases, RabbitMQ, Redis and object storage run locally. No cloud deployment, paid API, purchases, billing changes or external messages. Local CPU/RAM/disk still have a resource cost. Public URL is waived. Never delete volumes or change host/account settings for a test.

## Verified commands

Baseline `7a614c5`: supervisor host verification exit 0, typecheck, 13 unit tests, four integration tests, build, and scaled scenarios 1/2/4/7/10/11 PASS. Raw logs remain outside Git; [sanitized record](evidence/baseline-7a614c5.json) contains source SHA-256. Historical sandbox failures remain in CHECKPOINT.md and are not the current baseline status.

The integrated serving build has local static and socket-free evidence. The fresh host procedure runs scenario 12 in a portless Compose project. It stops assessment during the load test and retains evidence and volumes when it stops the project. [Host procedure](publication.md) · [Current checks](decisions/validation.md)

## Scaling and limits

The result-day demand averages about 556 lookups/s (2 million/hour). Serving reads indexed, immutable candidate projections from its own database and clock. The API and projection worker scale separately from the scoring workers. The host driver verifies release at T−1ms, T and T+60s, then collects authenticated `/result` latency and successful throughput during the assessment outage. Actual throughput and the saturation point remain pending.

Cards at 900k/48h average about 5.2 downloads/s; peak is unspecified. PDF generation is bounded by CPU and object writes; add card workers after measuring one-worker service time. Redis caches immutable artifact bytes after owner authorization and active-version checks. Cache failure falls back to S3. Cache is never the job authority.

Allocation uses capability buckets and augmenting paths. Typical fixtures avoid a candidate-by-seat matrix, but worst-case repair can still be expensive; no 900k performance claim. Allocation currently plans/writes in one job transaction; scaled cohorts only. A production version needs staged chunk writes and atomic activation of a validated complete plan, plus a measured larger-cohort planner.

Scoring is one job per sheet/version with an immutable completion row. More score workers fill independent gaps. Normalization is a full frozen-population step and currently runs in memory. Production 900k ×150 questions is 135 million question evaluations per full pass; use bounded chunks and database-backed statistics before claiming that scale. Keep unresolved required sheets in the barrier.

Notification demand would be 500 delivered candidates/s. SMS limited to 100/s alone takes at least 150 minutes for 900k, before loss. Delivery/fallback/department workflows are not implemented; no account channels are changed.

## Recovery and monitoring

Use owner `/admin/jobs` for queue depth, attempt count, dead jobs, alerts and durable fault hits; owner `/admin/state` for domain snapshots; logs include trace IDs. Monitor oldest pending job/outbox age, dead queue growth, blocked workflows, S3 failures and lease recovery rate. These are exposed raw diagnostics, not a finished alerting dashboard.

Restart one worker with `docker compose restart card-worker`. Multiple replicas claim with SKIP LOCKED. For a synchronized fault demonstration use the scenario runner rather than an unsynchronized random kill. Completed jobs and old scores remain immutable/idempotent. Retry a blocked workflow through its resume endpoint only after the underlying required data issue has been resolved; human correction UI is still absent.

For exhausted card jobs, resolve the underlying storage/service failure, then call Credentials `POST /admin/cards/<candidateId>/reprint` with `Authorization: Bearer <ADMIN_TOKEN>` and a fresh UUID `Idempotency-Key`. No request body or new photograph is needed. Retain the returned `{cardId, version}` and reuse the same key if the response is lost: duplicates return that receipt without additional jobs. A different key requests another version. The operation queues priority 0 using the latest requested seat/photo; it never revives a withdrawn seat (409). Key reuse across photo and reprint operations also returns 409. Missing/invalid administrator credentials, including candidate tokens, return 401.

Poll the candidate's authenticated `/card` and check both QR APIs after completion. A valid predecessor stays valid until an atomic reprint swap; cards already revoked by photo acceptance remain invalid throughout recovery. Inspect `/admin/jobs` for the new urgent job and retained dead-job history. Recovery does not reset old attempts or bypass lease/version fencing. Host verification must run `node --import tsx scripts/native-verify.ts` against its fresh temporary PostgreSQL/S3 services, then scenario 5 and the combined regression in a supervisor-controlled isolated Compose project. Existing environments must remain untouched.

Migrations take an owner advisory lock and checksum prior files; changed historical migrations fail closed. Seed is idempotent. PostgreSQL databases/roles forbid cross-owner connections. API/worker processes run under their owner role, not the Postgres superuser. Local fixtures are public demo credentials.

S3rver is a local filesystem S3 subset with a mandatory signed-request gate. No host storage port is published. Accepted bytes are content-addressed or version/attempt addressed. Object orphans are retained; garbage collection is intentionally absent. A single host and its volumes do not provide disaster recovery. Backup/restore and actual disk-loss durability have not been exercised.

## Cost model

Assessment incremental purchased infrastructure/API cost: zero. No production monthly quote is claimed. Production costs would include compute, DB replicas/backups, broker storage, cache, object retention/requests/egress and channel sends. Those depend on measured artifacts, retention, traffic and vendor contracts; a fabricated monthly price would be misleading.


Pure planner measurement (not end-to-end): the recorded 10,000-candidate feasible fixture completed in 18.518 ms, approximately 540,016 candidates/s, with reported heap use 17,677,240 bytes. See `docs/evidence/allocation-benchmark.json`. It is one friendly fixture on this host, not a 900k benchmark or a result-day capacity estimate.
