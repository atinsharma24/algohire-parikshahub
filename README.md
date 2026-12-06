# ParikshaHub

ParikshaHub is a local, scaled-down exam processing platform. Admissions, credentials, assessment and result serving have separate PostgreSQL roles. Independently scalable workers run allocation, PDF generation, ingestion, scoring, normalization, publication and result projection. PostgreSQL stores durable jobs and RabbitMQ carries owner events through outbox/inbox transactions.

**Deployment:** not deployed; employer update waives a live URL. No paid infrastructure/API is used. **Current verification status:** see [CHECKPOINT.md](CHECKPOINT.md). Do not infer a live pass from implemented source.

## One-command start

With a container runtime and Compose installed:

```sh
docker compose up --build -d --wait
```

This starts the local project containers, applies additive checksummed migrations, seeds 12 invented candidates and 18 seat slots across three shifts, and starts the Vite UI at http://localhost:5173. Admissions, credentials, assessment and serving listen on loopback ports 3001–3004, respectively. The standalone Credentials QR API uses loopback port 3005, Delivery uses 3006, and the synthetic notice simulator uses 3011. Infrastructure has no public host ports. The `minio` Compose service runs a private, disk-backed S3rver subset.

Demo candidate tokens are `demo-token-1` through `demo-token-12`. Use `local-admin` for staff APIs and `local-internal` for the hub and gateway callback. The UI supports candidate payment and card checks. Timed results and candidate revision history are available through the serving API.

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

The runner establishes prerequisites and checks a scaled-down cohort through real HTTP APIs. `SEED=20261205` controls synthetic answers. `all` covers 1,2,4,7,10,11. A **fresh project namespace** is required for a new synchronized fault run, because completed immutable artifacts are deliberately not reset. Never remove existing volumes to get a green test.

```sh
# Isolated fault run, preserving all previous volumes/data:
COMPOSE_PROJECT_NAME=ph-case-16 docker compose up --build -d --wait
COMPOSE_PROJECT_NAME=ph-case-16 docker compose run --rm tools npm run scenario -- 16
```

Only run one namespace with these loopback ports active at a time; `docker compose stop` preserves its volumes. Scenario 16 injects one corrupt required image, proves 11 other sheets score and proves the result barrier stays closed. Fault controls are local admin endpoints. Workers consume a durable switch and SIGKILL themselves after object upload or score computation; Compose restarts them and the runner verifies the same job was reclaimed with a new lease. No Docker socket is mounted into any application container.

Ordinary tests use only invented data. The answer-key immutability fixture rolls back and checks visibility from a second connection. Runtime integration tests retain uniquely named jobs, poison alerts, outbox events and an S3 object, so use an isolated namespace. For a new interruption demonstration or a different seed, use a fresh namespace. [Test isolation](docs/decisions/0011-testing-clock.md)

After Minimum verification, the supervisor can run the fresh-project scenario 12 driver. It runs the baseline suite, prepares the timed release, stops assessment processes, compares every result with its expected response, and benchmarks authenticated `/result` requests while assessment is down.

```sh
./scripts/verify-serving.sh ph-serving-run-01
```

The driver uses a private Compose network and publishes no host ports. It stops its project on exit and retains its volumes and evidence. Use a new project name for each run. [Publication and host verification](docs/publication.md)

Run `./scripts/verify-notices.sh` in its own fresh project for scenario 13. It runs the baseline, prepares scenario 12, and immediately verifies notifications. Both drivers retain the Git SHA, worktree status and logs under `docs/evidence/serving-host/`. [Notification verification](docs/notifications.md)

### Authenticated admit-card benchmark

In a fresh local Compose project, start the services and run `docker compose run --rm tools npm run scenario -- 4` to prepare 12 ready synthetic cards. From the same project, run:

```sh
docker compose run --rm -e MODE=both -e LOAD_SECONDS=10 -e CONCURRENCY=1,10,25,50,100 tools npm run load:card
```

`MODE=both` (default) runs separate status and download ramps. Use `status` or `download` to time just one endpoint. `LOAD_SECONDS` sets each stage's duration (default 10), `CONCURRENCY` sets the closed-loop stages (default `10,25,50,100`), and `REQUEST_TIMEOUT_MS` defaults to 5000. Compose sets `CREDENTIALS_URL`. For a host run against the same stack, use `CREDENTIALS_URL=http://127.0.0.1:3002 npm run load:card`.

Preflight checks rejected credentials, matches status to the Credentials roster, checks the candidate and card ID in each PDF, and downloads each PDF twice to establish 12 stable, distinct SHA-256 digests. Those reads warm the cache. Timed responses must match the candidate's expected status or PDF digest. Each stage emits one JSON line with HTTP status and failure counts, end-to-end latency percentiles, request rates, and verified PDF throughput. A failed preflight, failed request, or empty stage exits nonzero. These measurements cover a warm-start, 12-candidate dataset on one shared local host. Cache hits are unmeasured and entries can expire during longer ramps.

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

Walkthrough video is pending. Earlier host runs verified scenario 12 and result load with assessment stopped. The notification-integrated revision awaits both a fresh outage run and its first end-to-end scenario 13 run. [Validation ledger](docs/decisions/validation.md)
