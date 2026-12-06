# ParikshaHub

Local recruitment-exam core: admissions/payments/allocation, credentials and assessment are three independently deployable services with separate PostgreSQL roles. Background allocation, PDF, ingestion, scoring and normalization workers use durable PostgreSQL jobs; RabbitMQ carries owner events through outbox/inbox transactions.

**Deployment:** not deployed; employer update waives a live URL. No paid infrastructure/API is used. **Current verification status:** see [CHECKPOINT.md](CHECKPOINT.md). Do not infer a live pass from implemented source.

## One-command start

With a container runtime and Compose installed:

```sh
docker compose up --build -d --wait
```

This starts only local project containers, applies additive checksummed migrations, seeds 12 invented candidates and 18 seat slots across three shifts, and starts the Vite UI at http://localhost:5173. API ports: admissions 3001, credentials 3002, assessment 3003, loopback only. Infrastructure has no public host ports. `minio` is the retained Compose storage service name; its implementation is a private, disk-backed S3rver subset after the original MinIO image became unavailable.

Demo candidate tokens: `demo-token-1` … `demo-token-12`. Admin: `local-admin`. Hub/gateway callback: `local-internal`. These are intentionally public local fixtures, not real credentials. UI supports candidate payment/card checks. Staff workflows use the documented APIs.

## Verify

```sh
./scripts/verify.sh
# Individual checks:
docker compose run --rm tools npm run check
docker compose run --rm tools npm test
docker compose run --rm tools npm run test:integration
docker compose run --rm tools npm run scenario -- all
```

The runner establishes prerequisites and checks a scaled-down cohort through real HTTP APIs. `SEED=20261205` controls synthetic answers. `all` covers 1,2,4,7,10,11. A **fresh project namespace** is required for a new synchronized fault run, because completed immutable artifacts are deliberately not reset. Never remove existing volumes to get a green test.

```sh
# Isolated fault run, preserving all previous volumes/data:
COMPOSE_PROJECT_NAME=ph-case-16 docker compose up --build -d --wait
COMPOSE_PROJECT_NAME=ph-case-16 docker compose run --rm tools npm run scenario -- 16
```

Only run one namespace with these loopback ports active at a time; `docker compose stop` preserves its volumes. Scenario 16 injects one corrupt required image, proves 11 other sheets score and proves the result barrier stays closed. Fault controls are local admin endpoints. Workers consume a durable switch and SIGKILL themselves after object upload or score computation; Compose restarts them and the runner verifies the same job was reclaimed with a new lease. No Docker socket is mounted into any application container.

Ordinary tests use only invented data. The answer-key immutability fixture now rolls back and checks visibility from a second connection; its new database regression awaits execution. Runtime integration tests still retain uniquely named jobs, poison alerts, outbox events and an S3 object: use an isolated namespace. See [test isolation and evidence](docs/decisions/0011-testing-clock.md). Re-running upload scenarios in an already populated namespace verifies idempotent retained state; use a fresh namespace to re-demonstrate interruption. Do not change a seed on an existing frozen logical-sheet cohort.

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
- [Gateway and scanning simulators](docs/simulators.md)
- [Operations and actual evidence limits](docs/operations.md)
- [Current checkpoint](CHECKPOINT.md)
- [Supervisor integration gates](docs/decisions/validation.md#remaining-gates-and-operational-limits)

Walkthrough video: not recorded. Independent timed publication exists as a **separate unmerged extension**. Its host scenario 12 preparation **failed HTTP 409** after answer-key test pollution; scoring-down verification and result-load testing did not run. The isolation fix needs a fresh database rerun; the load runner refuses a health-probe substitute and has not produced result-load evidence. No push, submission, deployment or external messaging is authorized.
