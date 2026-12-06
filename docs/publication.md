# Independent result publication

The serving owner is integrated with allocation v2 and the answer-key fixture rollback fix. The latest-key publication guard is unchanged. An early host attempt returned HTTP 409 after an immutability test committed a higher key than the completed v2 workflow; that is now historical. A fresh project on `2163c7c` then passed timed release, the assessment outage and zero-error load (see [Current verification](#current-verification)). [Historical serving manifest](evidence/serving-local-verification.json) · [Validation ledger](decisions/validation.md)

## Data and release boundary

Serving has its own PostgreSQL role and database, API on loopback port 3004, inbox, outbox, projection jobs, consumer and relay. PostgreSQL roles restrict cross-owner connections. RabbitMQ carries events and each owner’s PostgreSQL job ledger stores recoverable work.

1. Assessment's existing exact sheet identity/key-version barrier finishes normalization. `ResultRevisionReady` means calculation ready, not permission to publish.
2. An administrator calls `POST /publications` with a ready workflow, consecutive revision, reason, future whole-minute UTC `publishAt`, and explicit `finalKey:true`. The workflow must use the latest registered key. This declares that immutable key final for this publication; there is no objection-closing or attendance workflow. The immutable schedule and publication job commit together. An identical retry returns the retained schedule; a changed retry returns 409.
3. The independently scalable publication worker rechecks exact final-key score identities and creates a private, content-addressed JSON snapshot. It contains one minimal candidate result per identity: marks/rank, per-question outcomes, sheet/image digest, key/scorer/answer version and normalization digest. No DOB, answer image, original responses or photo enters the serving snapshot. This is bounded to **10,000 rows**, not a 900k implementation.
4. After S3 upload, the fenced completion transaction emits `ResultPublicationPrepared` through the outbox. A crash before commit leaves an orphan; retry produces the same bytes. The retained event references object key, SHA-256, count, sorted identity digest, schedule, reason and predecessor.
5. Serving validates producer/version, records inbox plus a durable projection job before broker acknowledgement, then verifies original object bytes, metadata, exact identities, unique ranks and key version. Out-of-order corrections wait/retry for their predecessor. Different bytes under an existing revision fail closed. Same revision/digest is a business duplicate even under another event ID.
6. One serving transaction inserts the revision and **all** indexed candidate rows, records `ResultProjectionPrepared`, and completes the fenced job. Failed imports roll back together. Database triggers reject revision/result mutation or deletion. Histories and source objects are retained.
7. Every candidate read chooses the highest complete revision whose `publish_at <= serving business clock` in **one SQL statement**. That immutable schedule is the authoritative atomic visibility boundary. No timer worker or per-candidate activation loop can release a partial population. The query uses PostgreSQL statement time when the test clock is unfrozen. In-flight requests use their own statement snapshot; network delivery is not simultaneous observation worldwide.

Preparation must finish before release. A snapshot first staged after its minute is rejected rather than silently published late. **Missed-schedule recovery is not implemented**: do not delete/alter an immutable schedule or move the clock backwards to repair it. Stop at that boundary and design an explicit superseding schedule workflow. Current corrections require the same cohort, a newer key, consecutive revision and a later release. Notifications, department updates, selection and scenario 14 are outside this slice.

The release gate has no upstream API, broker, cache or S3 dependency. Stopping assessment API, score/normalize/publication workers, assessment consumer and relay leaves already prepared results readable. Serving API/database/host outages still affect availability. One local host is not HA. A transaction that starts just before the minute but commits afterward can delay visibility; prepare well ahead. No incomplete or early rows are exposed.

## Authentication and time

`GET /result` derives the candidate exclusively from `Bearer demo-token-1` through `demo-token-12`. There is no candidate selector, arbitrary-revision lookup or public bulk result export. Query parameters are rejected. Before publication it returns HTTP 202 with only `{candidateId,status:"unpublished"}`. After publication it returns HTTP 200 with only that candidate's result, revision, previous revision, reason, release time and normalization digest. All responses use `Cache-Control: no-store`.

`GET /result/revisions` returns only this candidate's already eligible revisions, including each retained mark/outcome/rank and reason, so changes can be compared. It does not reveal a staged correction. Admin diagnostics are separately authenticated. Demo tokens and local admin/internal tokens are synthetic fixtures, not production identity.

Serving's `POST /admin/clock` uses its own database clock for every release decision. Once frozen, it can advance, but cannot retreat; unfreezing is rejected until wall time catches up. Operational leases/retries always use real database time. Tests deliberately leave the project clock frozen after the demonstrated minute; inspect `/admin/state` rather than assuming wall-clock mode. No system clock or host setting changes.

## Supervisor host verification

After the fresh Minimum gate, run from this checkout with a Compose version that supports `!reset` and `up --wait`. Use a new `ph-serving-*` project name every time.

```sh
bash -o pipefail -c './scripts/verify-serving.sh ph-serving-run-01 2>&1 | tee docs/evidence/host-serving-run-01.log'
```

The driver refuses an existing project with containers, networks, or volumes. Its override removes all host port bindings, and its build uses a project-specific image tag. The exit trap stops only the verification project and retains its volumes. Run one driver per project name. A failed or successful attempt stays available for inspection in that stopped project. Start a new named project for a fresh timed demonstration.

1. Build and wait for the project. Run typecheck, unit tests, integration tests and the web build. Run scenarios 1/2/4/7/10/11 on the same database after the integration suite. Require scenario 2 to report a verification job and `matches:true`.
2. Run `12 prepare`. Schedule revision 1 for the complete key-v2 workflow, prove identical retry and conflicting retry behavior, and wait for all 12 rows to stage through the broker. At T−1ms check both candidate routes and record the exact candidate response fixtures, their digest, and the staged snapshot digest.
3. Stop the assessment API, consumer, relay, ingestion worker, score worker, normalization worker and publication worker. Capture Compose process state, including all exited replicas and the running serving API. Run `12 verify-down` through the isolated tools container. Verify the project and snapshot identity, prove assessment is unreachable, check T−1ms again, advance serving to T and T+60s, and compare the complete results and revision history for all 12 candidates. Verify candidate scoping and clock monotonicity.
4. With assessment still stopped, load `/result` using all 12 candidate tokens. Every successful request must return HTTP 200 and match the full prepared row. The default closed-loop ramp runs 10 seconds per level at concurrency 1/10/25/50/100/200, with a five-second request timeout. The driver forwards optional `LOAD_SECONDS` and `CONCURRENCY` overrides. Each stage reports requests, successful RPS, p50/p95/p99/max latency, HTTP status counts and errors. It checks that the assessment API returns no HTTP response before and after each stage.

Keep the raw host log and the generated files under `docs/evidence/serving-host/<project>/` for review. The directory contains the Compose override, preparation fixture, process state and load output. Summarize measured results only after inspecting those files. Normalized average demand is about 556 lookups/s. Measurements on 12 warm rows in one local process network estimate local behavior at the tested concurrency levels. Production cohort size, arrival bursts, WAN and failover remain unmeasured.

The separate additive provisioning script `infra/add-serving.sql` exists for retained local projects whose PostgreSQL initialization already ran. The scenario 12 driver uses fresh volumes and provisions serving through `infra/init.sql`. Preserve old projects with immutable key fixtures or existing schedules. Run scenario 16 in its own namespace because its key v16 and corrupt image conflict with the normal cohort.

## Current verification

**Host-verified on `e50cd50`** (`ph-serving-final-outage-1841`, exit 0). After the test suites, build and baseline scenarios passed, scenario 12 staged 12 rows, stopped seven Assessment processes, and passed 24 published-lookup assertions at T and T+60s. Six 10-second `/result` stages at concurrency 1–200 served 421,701 successful requests with zero errors. The highest measured rate was 8,936 successful requests/s at concurrency 200, with p95 of 35.72 ms. Each snapshot is capped at 10,000 rows, and the load used 12 warm synthetic rows on one shared local host. [Host evidence](evidence/final-host-verified.json) · [Per-stage results](decisions/validation.md#host-load-results)

The earlier `2163c7c` host run also passed the outage and load checks, reaching 7,833 successful requests/s with zero errors and a highest p95 of 63 ms. On `453b594`, the notification driver ran only scenario 12 preparation before scenario 13. [Earlier outage evidence](evidence/serving-host-verified.json) · [Notification evidence](evidence/notification-host-verified.json)

Earlier sandbox-only results (18 socket-free tests; loopback listener failures) are historical. [Validation ledger](decisions/validation.md)
