# ParikshaHub

ParikshaHub is a local, scaled-down exam processing platform. Admissions, credentials, assessment and result serving have separate PostgreSQL roles. Independently scalable workers run allocation, PDF generation, ingestion, scoring, normalization, publication and result projection. PostgreSQL stores durable jobs and RabbitMQ carries owner events through outbox/inbox transactions.

The employer waived live deployment. The demo runs locally with zero purchased infrastructure or API spend. The walkthrough was recorded from the local run (2 min 44.5 sec). Live deployment: **Not deployed (waived)**. **Walkthrough:** [ParikshaHub engineering walkthrough (2:44.5)](https://drive.google.com/file/d/1UDdihINa0A6LtPUBRLJ0c7IaaBOXEX6f/view).

**Release status, 6 December 2026.** Host evidence across checkpoints covers **5/5 Minimum** scenarios (1, 2, 4, 7, 10) and **5/7 additional Strong** scenarios (5, 11, 12, 13, 16). The frozen source `c94f6c5` passed the final host regression and separate native suites: 55 unit, 25 integration (5 isolated skips), 22 native passes, 24 outage-publication assertions, and 473,732 verified result requests with zero errors. [Frozen release evidence](docs/evidence/frozen-release-verified.json) · [Historical host evidence](docs/evidence/latest-host-verified.json) · [Validation ledger](docs/decisions/validation.md).

## One-command start

From the repository root with Docker running and Docker Compose available:

```sh
docker compose up --build -d --wait
```

Once the command finishes, open the portal at http://localhost:5173. Compose installs dependencies in the image, applies additive checksummed migrations, and seeds 12 synthetic candidates and 18 seat slots across three shifts. Admissions, Credentials, Assessment and Serving listen on loopback ports 3001–3004, respectively. The standalone Credentials QR API uses 3005, Delivery uses 3006, and the synthetic notice simulator uses 3011. Infrastructure runs on the private Compose network. The `minio` service runs a private, disk-backed S3rver subset.

Demo candidate tokens are `demo-token-1` through `demo-token-12`. Use `local-admin` for staff APIs and `local-internal` for the hub and gateway callback. All tokens are synthetic fixtures, not production identity.

The UI has a role switch at the top. It is a local navigation convenience, not an authorization boundary. Each owner API checks the bearer token on every request.

- **Candidate portal** (`demo-token-N`): profile, fee payment, admit-card status and PDF download, photo update, QR validity check, published result and revision history. Candidates can only pay and upload a photo.
- **Staff & scanning hub**: enter `local-admin` to view owner state, jobs and alerts, workflow details, publications and the delivery report for each revision. Enter `local-internal` as the hub token to create an upload session and resume missing sheet images. Scheduling publications, faults, reprints, clocks and notice fixtures remain admin API calls.

## Verify

```sh
./scripts/verify.sh
# Individual checks:
docker compose run --rm tools npm run check
docker compose run --rm tools npm test
docker compose run --rm tools npm run test:integration
docker compose run --rm tools npm run scenario -- all
docker compose run --rm tools npm run scenario -- 5
```

Scenario 5 uses the candidate photo endpoint and both QR routes to verify an urgent admit-card replacement. [Credentials design and verification](docs/decisions/0019-credentials-authority.md)

The runner establishes prerequisites and checks a scaled-down cohort through real HTTP APIs. `SEED=20261205` controls synthetic answers. `all` covers the five Minimum scenarios (1, 2, 4, 7, 10) and Strong scenario 11. Use a **fresh project namespace** for each new synchronized fault run so existing immutable artifacts and volumes are preserved.

```sh
# Isolated fault run, preserving all previous volumes/data:
COMPOSE_PROJECT_NAME=ph-case-16 docker compose up --build -d --wait
COMPOSE_PROJECT_NAME=ph-case-16 docker compose run --rm tools npm run scenario -- 16
```

Only run one namespace with these loopback ports active at a time; `docker compose stop` preserves its volumes. Scenario 16 injects one corrupt required image, proves 11 other sheets score and proves the result barrier stays closed. Fault controls are local admin endpoints. Workers consume a durable switch and SIGKILL themselves after object upload or score computation; Compose restarts them and the runner verifies the same job was reclaimed with a new lease. No Docker socket is mounted into any application container.

Five integration cases are intentionally isolated from the ordinary Docker suite. Run `node --import tsx scripts/native-verify.ts` on a host with PostgreSQL binaries, Node dependencies and permitted local listeners for the separate native suites. The recorded final run passed 20 + 2 tests; these overlap with other suites. Ordinary tests use only invented data. The answer-key immutability fixture rolls back and checks visibility from a second connection. Runtime integration tests retain uniquely named jobs, poison alerts, outbox events and an S3 object, so use an isolated namespace. For a new interruption demonstration or a different seed, use a fresh namespace. [Test isolation](docs/decisions/0011-testing-clock.md)

After Minimum verification, the supervisor can run the fresh-project scenario 12 driver. It runs the baseline suite, prepares the timed release, stops assessment processes, compares every result with its expected response, and benchmarks authenticated `/result` requests while assessment is down.

```sh
./scripts/verify-serving.sh ph-serving-run-01
```

The driver uses a private Compose network and publishes no host ports. It stops its project on exit and retains its volumes and evidence. Use a new project name for each run. [Publication and host verification](docs/publication.md)

Run `./scripts/verify-notices.sh` in its own fresh project for scenario 13. It runs the baseline, prepares scenario 12, and immediately verifies notifications. Both drivers retain the Git SHA, worktree status and logs under `docs/evidence/serving-host/`. That directory stays local; the sanitized summaries are under `docs/evidence/`. [Notification verification](docs/notifications.md)

### Result lookup benchmark

After staging and releasing a complete result fixture, run `docker compose run --rm -e LOAD_SECONDS=10 -e CONCURRENCY=1,10,25,50,100,200 tools npm run load`. The recommended `verify-serving.sh` driver prepares the fixture and proves Assessment is stopped before measuring. Results are scaled local observations, not production capacity.

### Authenticated admit-card benchmark

In a fresh local Compose project, start the services and run `docker compose run --rm tools npm run scenario -- 4` to prepare 12 ready synthetic cards. From the same project, run:

```sh
docker compose run --rm -e MODE=both -e LOAD_SECONDS=10 -e CONCURRENCY=1,10,25,50,100 tools npm run load:card
```

`MODE=both` (default) runs separate status and download ramps. Use `status` or `download` to time just one endpoint. `LOAD_SECONDS` sets each stage's duration (default 10), `CONCURRENCY` sets the closed-loop stages (default `10,25,50,100`), and `REQUEST_TIMEOUT_MS` defaults to 5000. Compose sets `CREDENTIALS_URL`. For a host run against the same stack, use `CREDENTIALS_URL=http://127.0.0.1:3002 npm run load:card`.

Preflight checks rejected credentials, matches status to the Credentials roster, checks the candidate and card ID in each PDF, and downloads each PDF twice to establish 12 stable, distinct SHA-256 digests. Those reads warm the cache. Timed responses must match the candidate's expected status or PDF digest. Each stage emits one JSON line with HTTP status and failure counts, end-to-end latency percentiles, request rates, and verified PDF throughput. A failed preflight, failed request, or empty stage exits nonzero. These measurements cover a warm-start, 12-candidate dataset on one shared local host. Cache hits are unmeasured and entries can expire during longer ramps.

The `e50cd50` host benchmark exited 0 with 425,966 successes and zero errors across ten stages. [Per-stage results](docs/decisions/validation.md#host-load-results) · [Sanitized card evidence](docs/evidence/card-load-host-verified.json)

## Worker scaling and inspection

```sh
docker compose up -d --scale card-worker=2 --scale score-worker=2
docker compose logs --tail=100 card-worker score-worker
docker compose stop score-worker
docker compose start score-worker
```

`GET /admin/jobs` shows pending/running/done/dead jobs, attempts, traces, fences, faults and alerts for that owner. `GET /admin/state` exports owner-local scenario evidence. Bulk allocation stages infeasible plans without active partial assignments and atomically activates one complete cohort after capacity is sufficient. `POST /allocate/verify` creates a distinct verification job; inspect `verifications` in admin state. Run `MODE=allocation-verify` (Compose includes the worker). Cancellation and incremental active-cohort allocation are not implemented. See [allocation decisions and exact validation](docs/allocation-decisions.md).

## Documents

- [Solution, requirements, limitations and scenario matrix](docs/solution.md)
- [Architecture decision index: implemented choices and approved roadmap](docs/decisions/README.md)
- [Validation ledger: host baseline, allocation-native and current checks](docs/decisions/validation.md)
- [HTTP interfaces](docs/openapi.yaml)
- [Events and queues](docs/events.md)
- [Timed results and scenario 12 verification](docs/publication.md)
- [Gateway and scanning simulators](docs/simulators.md)
- [Operations and actual evidence limits](docs/operations.md)
- [Current checkpoint](CHECKPOINT.md)
- [Supervisor integration gates](docs/decisions/validation.md#remaining-gates-and-operational-limits)

## Verified status and limits

- **Scenario 13 (live, `453b594`, project `ph-serving-release-n13-1830`):** passed with 12 candidates. The run had 12 SMS accepts, one forced silent drop and 2 WhatsApp fallbacks. Ten candidates were confirmed at the cutoff and 12 were confirmed at the end. There were 0 same-channel duplicates and 1 cross-channel overlap (`demo-2`). A real lease reclaim occurred. In that run scenario 12 only reached preparation. [Evidence](docs/evidence/notification-host-verified.json)
- The `e50cd50` portless regression exited 0. Typecheck, 52/52 unit tests, 24/28 integration tests (four skipped), build and scenarios 1/2/4/7/10/11 passed. Scenario 12 passed 24 assertions with seven Assessment processes stopped. The result ramp served 421,701 verified requests with zero errors. [Sanitized regression evidence](docs/evidence/final-host-verified.json)
- Live Chrome QA on `da75601` (candidate-provided agent report) covered desktop/mobile, keyboard, identity and QR isolation, loading, offline recovery and staff negative cases. No critical defect was observed. The subsequent UI polish `f85f3fd` fixes four usability findings and passed 22 focused tests, typecheck and build. Populated/mutating browser flows and browser recheck of the polish remain unverified. [Validation ledger](docs/decisions/validation.md)
- Result snapshots are capped at 10,000 rows. Load used 12 warm synthetic candidates on one shared host. SMS-first delivery needs about 150 minutes to accept 900,000 notices at 100/s. Production-scale SLA and capacity-aware overflow remain unverified. [Operational limits and cost estimate](docs/operations.md)
