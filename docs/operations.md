# Local operations and evidence

Zero incremental expenditure: all dependencies, databases, RabbitMQ, Redis and object storage run locally. No cloud deployment, paid API, purchases, billing changes or external messages. Local CPU/RAM/disk still have a resource cost. Public URL is waived. Never delete volumes or change host/account settings for a test.

## Verified commands

See CHECKPOINT.md for the latest execution ledger. At this documentation milestone: host baseline install succeeded; independently `npm run check`, 12 unit/domain/HTTP/S3 tests, `npm run build`, and Compose configuration validation pass. Full Compose build was blocked by the sandbox writing Buildx activity under `~/.docker`. ACTION_REQUIRED.md gives the supervisor command. A real local S3 HTTP roundtrip and privacy gate passed; live DB, broker, kill/restart and load evidence is still pending. Native PostgreSQL initdb was also denied shared memory; no settings were changed. No throughput numbers are invented.

## Scaling and limits

Result-day average demand is about 556 lookups/s (2 million/hour). It is a requirement calculation, not a measured capacity. A result read model/serving service is not yet implemented, so no result lookup benchmark or service-down availability is claimed. The load runner now refuses health probes and requires RESULTS_URL, varied authenticated identities, concurrent requests, percentiles and error counts. Because result serving is absent it has not been run and no result-load figures exist.

Cards at 900k/48h average about 5.2 downloads/s; peak is unspecified. PDF generation is bounded by CPU and object writes; add card workers after measuring one-worker service time. Redis caches immutable artifact bytes after owner authorization and active-version checks. Cache failure falls back to S3. Cache is never the job authority.

Allocation uses capability buckets and augmenting paths. Typical fixtures avoid a candidate-by-seat matrix, but worst-case repair can still be expensive; no 900k performance claim. Allocation currently plans/writes in one job transaction; scaled cohorts only. A production version needs staged chunk writes and atomic activation of a validated complete plan, plus a measured larger-cohort planner.

Scoring is one job per sheet/version with an immutable completion row. More score workers fill independent gaps. Normalization is a full frozen-population step and currently runs in memory. Production 900k ×150 questions is 135 million question evaluations per full pass; use bounded chunks and database-backed statistics before claiming that scale. Keep unresolved required sheets in the barrier.

Notification demand would be 500 delivered candidates/s. SMS limited to 100/s alone takes at least 150 minutes for 900k, before loss. Delivery/fallback/department workflows are not implemented; no account channels are changed.

## Recovery and monitoring

Use owner `/admin/jobs` for queue depth, attempt count, dead jobs, alerts and durable fault hits; owner `/admin/state` for domain snapshots; logs include trace IDs. Monitor oldest pending job/outbox age, dead queue growth, blocked workflows, S3 failures and lease recovery rate. These are exposed raw diagnostics, not a finished alerting dashboard.

Restart one worker with `docker compose restart card-worker`. Multiple replicas claim with SKIP LOCKED. For a synchronized fault demonstration use the scenario runner rather than an unsynchronized random kill. Completed jobs and old scores remain immutable/idempotent. Retry a blocked workflow through its resume endpoint only after the underlying required data issue has been resolved; human correction UI is still absent.

Migrations take an owner advisory lock and checksum prior files; changed historical migrations fail closed. Seed is idempotent. PostgreSQL databases/roles forbid cross-owner connections. API/worker processes run under their owner role, not the Postgres superuser. Local fixtures are public demo credentials.

S3rver is a local filesystem S3 subset with a mandatory signed-request gate. No host storage port is published. Accepted bytes are content-addressed or version/attempt addressed. Object orphans are retained; garbage collection is intentionally absent. A single host and its volumes do not provide disaster recovery. Backup/restore and actual disk-loss durability have not been exercised.

## Cost model

Assessment incremental purchased infrastructure/API cost: zero. No production monthly quote is claimed. Production costs would include compute, DB replicas/backups, broker storage, cache, object retention/requests/egress and channel sends. Those depend on measured artifacts, retention, traffic and vendor contracts; a fabricated monthly price would be misleading.


Pure planner measurement (not end-to-end): the recorded 10,000-candidate feasible fixture completed in 18.518 ms, approximately 540,016 candidates/s, with reported heap use 17,677,240 bytes. See `docs/evidence/allocation-benchmark.json`. It is one friendly fixture on this host, not a 900k benchmark or a result-day capacity estimate.
