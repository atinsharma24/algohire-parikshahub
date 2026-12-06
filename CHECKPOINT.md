# Release documentation — 6 December 2026 (current)

Branch `docs/final-release-dec6` from `e50cd50`. Feature freeze **20:00 IST**, deadline **23:59 IST**. This section supersedes the statuses in the sections below, which are kept as history.

- **Scenario 13 live PASS** on `453b594` (`ph-serving-release-n13-1830`, exit 0). Baseline scenarios 1/2/4/7/10/11 passed; scenario 2 recorded `matches:true`. Scenario 12 ran only its **preparation** phase. Notice results: 12 candidates, 12 SMS accepts, one forced silent drop, 2 WhatsApp fallbacks, 13 provider deliveries. Ten candidates were confirmed at the cutoff and 12 at the end, with none unreached. There were 0 same-channel duplicates and 1 cross-channel overlap (`demo-2`). A real lease reclaim occurred. [Evidence and log hashes](docs/evidence/notification-host-verified.json)
- **Host PASS on `e50cd50a434afd4989f0ab3169d33441f56bf3c1`.** Fresh portless project exited 0. Typecheck, 52/52 unit tests, 24/28 integration tests (three isolated Allocation skips and one isolated Credentials skip), build and scenarios 1/2/4/7/10/11 passed. Scenario 12 stopped seven Assessment processes and passed 24 assertions. Six 10-second result stages served 421,701 successful requests with zero errors. [Sanitized regression evidence](docs/evidence/final-host-verified.json)
- **Card load PASS on `e50cd50`.** Exit 0, 425,966 successes and zero errors across ten status and PDF stages. PDF digests were checked for 12 warm synthetic candidates. [Sanitized card evidence](docs/evidence/card-load-host-verified.json)
- **Coverage across checkpoints.** 5/5 Minimum (1, 2, 4, 7, 10) and 5/7 extra Strong (5, 11, 12, 13, 16). Scenario 5 and 16 gates passed on `04243b7`. Scenario 7 also passed on that checkpoint. Scenarios 3 and 9 and Outstanding work remain outside release scope. [Earlier scenario gates](docs/evidence/strong-scenario-gates.json) · [Scenario matrix](docs/solution.md#scenario-status)
- **UI-only follow-up `da75601`.** Typecheck, build and 21/21 focused tests passed. Atin reported live desktop Chrome passes for candidate switching, QR clearing, navigation, pending state and the admin overview. Favicon 404 was cosmetic. The later full regression on `da75601` passed (54 unit, 24 integration, four skips, 409,333 successful result requests, zero errors). Native isolated verification passed 20 tests. [Evidence](docs/evidence/latest-host-verified.json). Subsequent UI polish `f85f3fd` passed 22 focused tests, typecheck and build; see [UI evidence](docs/evidence/frontend-polish.json). Populated browser flows and final polish browser recheck remain unverified. [Validation ledger](docs/decisions/validation.md)
- **Handoff.** Final walkthrough recorded at 2 min 44.5 sec. Deployment is waived. Final frozen host and native verification passed on `c94f6c5`; see [evidence](docs/evidence/frozen-release-verified.json). The recorded Scenario 4 passed with two attempts and 12 cards; helper cleanup exit was nonzero. Publication and viewer-link verification are separate submission steps. Snapshot cap is 10,000 rows, and 900,000-candidate production capacity remains unverified. [One-command start](README.md#one-command-start) · [Operational limits](docs/operations.md)

---

# Card recovery fix — 6 December 2026 (historical)

Current branch: `fix/card-recovery`. Added administrator `POST /admin/cards/:candidateId/reprint` with UUID idempotency keys, using the existing owner transaction. Exhausted generation retries recover from the latest stored photo/seat without resetting old jobs. Urgent priority, duplicate receipts, generation/lease fencing and withdrawn-seat restrictions are preserved.

Typecheck, web build, OpenAPI YAML parse and whitespace checks passed. All 23 unit tests and 19 native integration tests passed with approved local listener access; initial sandbox runs were blocked by `listen EPERM`. Native fixtures used fresh temporary PostgreSQL/S3, with cleanup confirmed. Recovery assertions include both initial and photo-reissue exhaustion, concurrent duplicate requests, unauthorized rejection, cross-operation conflicts and old QR invalidity. [Exact evidence and source hashes](docs/evidence/card-recovery.json).

Supervisor still needs a fresh isolated Compose scenario 5 and combined regression, RabbitMQ and real Redis checks, and the existing publication/outage/load gates. Existing Docker environments, other worktrees, account/workflow settings and sandbox configuration were unchanged. Changes are uncommitted for supervisor review; no push was made.

---

# Serving integration — 6 December 2026 (historical; later host runs passed scenario 12, see top)

Branch `feature/serving-results`, based on `0defe1d`. Feature freeze **20:00 IST** and official deadline **23:59 IST**. Later sections record earlier work.

- Integrated result publication and serving from the 26-file verified source manifest. Allocation v2, its verification worker and the rollback fixture remain intact. All 14 historical migrations are byte-identical. The latest-key publication guard matches the verified source.
- The earlier host attempt failed with HTTP 409 at scenario 12 preparation because an immutable test key exceeded the completed workflow key. The fresh driver uses a unique project, image and evidence directory with no host port bindings. It runs the baseline scenarios after integration tests, then tests timed release and result lookup while assessment is stopped.
- Typecheck, web build, 18 socket-free tests, shell syntax, static Compose configuration and OpenAPI checks passed. Mocked script checks exercised both scenario phases and validated the load runner with synthetic responses. The full unit suite had three blocked loopback tests. The native harness stopped at its first loopback probe. Fresh integrated PostgreSQL, RabbitMQ projection, live timed release, scoring outage and result measurements remain pending.
- Git could not create the linked-worktree index lock under the sandbox. The reviewed integration remains as working-tree changes.
- Optional scoring refinements were deferred at the serving runtime gate. [Current evidence](docs/evidence/serving-integration.json) · [Historical evidence](docs/evidence/serving-local-verification.json) · [Host verification procedure](docs/publication.md)

---

# Earlier immutability review — 6 December 2026

Base `e24cef9`, `feature/minimum-allocation`; sole writer. Feature freeze **20:00 IST**, official deadline **23:59 IST**. Earlier milestones below are historical and do not override this status.

- Fixed answer-key immutability test with BEGIN/final ROLLBACK, savepoints around expected rejected writes, second-connection count/max before/during/after, and retained reason assertion. Production latest-key guard unchanged.
- `npm run check`: exit 0. Socket-free allocation/scoring command: 15 passed, 0 failed. `npm test`: exit 1 at tsx IPC listen EPERM; native harness: exit 1 at initial loopback listen EPERM, before database tests. New isolation regression is **not runtime verified**; no escalation used.
- Runtime integration fixtures still retain unique jobs/outbox/poison alerts and an S3 object. Isolating multi-connection committed effects without changing test semantics is deferred; use an isolated namespace.
- Added [22 ADRs and index](docs/decisions/README.md), compatibility allocation links and [validation ledger](docs/decisions/validation.md). [Current exact evidence](docs/evidence/test-isolation-review.json) separates these checks from prior allocation-native 18-unit/7-integration and historical host baseline results.
- Serving remains a **separate unmerged extension**. Its host scenario 12 prepare **FAILED HTTP 409** after test-key pollution; scoring-down and result load did not run. See [publication status](docs/publication.md). Existing polluted history is unchanged; a fresh isolated namespace is required for new proof.
- No production feature logic changed. Original checkout, shared Docker, Git metadata/history and remote were untouched. No account/workflow policy changes, external sends, paid resources or other agents. Diff remains uncommitted for supervisor review; no new Git write attempted.

---

## 2026-12-06 isolated allocation branch update

Baseline `7a614c5`, branch `feature/minimum-allocation`. Added distinct durable
verification with real recomputation and tamper failure evidence, v1-equivalent
free-first scanning, explicit latest-first v2 with stored-v1 preservation, and staged
blocked plans with shortage witnesses and recovery after added capacity.

Final `npm run check`: exit 0. `npm test`: tests 18, pass 18, fail 0, skipped 0.
`node --import tsx scripts/native-verify.ts`: tests 7, pass 7, fail 0, skipped 0;
`nativeIntegrationPassed:true`, `containers:false`, `brokerTested:false`.
HTTP verification runs through a real worker against fresh native PostgreSQL.
Stored-output tampering, table tampering and changed input all fail durably; blocked
plans write no active allocations/events. 2,000 v1 reference fixtures and independent
exhaustive matching oracles pass. Full Docker/broker and 900k scenario 2 remain
unverified on this branch. Cancellation is future Strong work, not implemented.

See [allocation ADRs and handoff](docs/allocation-decisions.md) and
[recorded evidence](docs/evidence/allocation-final.json). No commit: sandbox denied
Git's linked worktree index lock outside this workspace. Original checkout and
Docker services were not modified. Earlier checkpoint entries below are historical.

# Active implementation checkpoint — 5 December 2026

Candidate authorized implementation; one writer; zero incremental expenditure. Feature freeze target 6 December 14:00 IST; official deadline 23:59 IST. No deadline guarantee.

## S3 Docker hostname repair — 6 December 2026 (latest)
- Read adjacent `../algohire-research-2026-12-05/host-verify.log`: host reports healthy infrastructure, typecheck and 12/12 unit tests passed; integration 3/4 passed, with S3 CreateBucket failing `NoSuchBucket`. User reports actual Docker startup succeeded. Earlier sandbox startup blockers below are historical.
- Confirmed installed S3rver virtual-host middleware treats Docker hostname `minio` as a bucket and prepends it to the request path. Set only `vhostBuckets:false` in the constructor; the SigV4 HMAC validation gate is unchanged.
- Regression uses an actual AWS SDK endpoint `http://minio:<ephemeral-port>` with client-local DNS lookup to loopback, preserving the hostname in the signed Host header. No system DNS/hosts changes. Before the fix: IP test passed; `minio` test reproduced `NoSuchBucket` at CreateBucket. After: both hostname paths pass bucket creation and signed byte roundtrip; unsigned bucket/object reads, forged signatures and SDK wrong-secret requests return 403.
- Independently ran `npm run check`: PASS. `node --import tsx --test tests/*.test.ts`: PASS, **13/13**, using approved local socket execution. Initial `npx tsx --test tests/storage.test.ts` was blocked by sandbox IPC socket EPERM; this is not a test pass. Local S3 children were stopped by test cleanup.
- No Compose commands run during this repair. Host rebuild and integration verification remain pending; no integration pass or live workflow completion claimed. Supervisor: `docker compose up --build -d --wait`, then `./scripts/verify.sh` after this writer exits.
- Scope: `scripts/object-store.cjs`, `tests/storage.test.ts`, this checkpoint. No paid resources, security bypass, account/global settings, deployment or competing writers.
- GitHub read-only check confirms `atinsharma24/algohire-parikshahub` is private; origin is its HTTPS URL and current branch is main. `git add scripts/object-store.cjs tests/storage.test.ts CHECKPOINT.md` failed: `.git/index.lock: Operation not permitted` under the read-only Git metadata restriction. No commit or push attempted after that failure. Supervisor commands: `git add scripts/object-store.cjs tests/storage.test.ts CHECKPOINT.md`; `git commit -m "fix: preserve path-style S3 buckets on Docker hostnames"`; `git push origin main` (normal push only).

## Current milestone
- Read both complete architecture reports, private brief/update, prior checkpoint and solution.
- Host preflight reported successful install, typecheck and 6 tests. Independently reran baseline: typecheck, 6 tests and Vite build passed.
- Implemented deterministic augmenting-path capacity allocation, durable generic jobs with priority/leases/fences, versioned cards, upload sessions/identity/hash conflicts, immutable keys/scores and persistent normalization workflow.
- `npm run check && npm test`: PASS, 11 tests, including 1,000 independently exhaustive allocation cases and hand-calculated population SD/zero-SD/tie fixtures.
- Original MinIO image: Docker Hub access denied; Quay unauthorized. Replaced with local filesystem S3rver dependency and explicit unsigned-request rejection; integration unverified.
- `docker compose config --quiet`: PASS.
- `docker compose up --build -d --wait`: FAIL at Buildx host activity-file write. PostgreSQL/RabbitMQ pulls completed. No sandbox bypass. See ACTION_REQUIRED.md.
- Ready for host build: **yes**, as of this milestone. `docker compose up --build -d --wait`, then `./scripts/verify.sh`. Runner and database/S3 integration checks are implemented; execution remains pending.
- No live scenario, throughput or minimum completion claimed. No commit yet. No push, deployment, billing, messaging or account settings changed.

## Runtime infrastructure milestone
- `npm run check && npm test`: PASS, **12 tests**. Includes a real local S3 process with signed write/read and unsigned/forged/wrong-secret rejection. Test child is stopped afterward.
- `tsx scripts/native-verify.ts`: FAIL at `initdb`: shared-memory `shmget` denied (Operation not permitted). No settings changed, no running PostgreSQL child remained, no bypass attempted. Raw log retained locally and excluded from Git.
- `tsx scripts/allocation-bench.ts`: 10,000 synthetic candidates/slots planned in 18.518 ms, about 540,016 candidates/s on that feasible pure fixture. This is **not** DB, broker, 900k or result lookup throughput. Artifact: `docs/evidence/allocation-benchmark.json`.
- Container image digests pinned to the images actually pulled for PostgreSQL, RabbitMQ and Redis.
- Host build remains blocked pending supervisor; source is ready for `docker compose up --build -d --wait` followed by `./scripts/verify.sh`.

## Identity barrier and Git milestone
- Added AllocationClosed count + sorted identity digest. Assessment refuses a workflow until received roster matches the exact activated cohort; out-of-order events cannot shrink the expected population.
- Re-ran typecheck and all **12 tests** after this change: PASS.
- `git add <explicit source/docs allowlist>`: FAIL, `.git/index.lock` Operation not permitted. No commit/index changes, no bypass. ACTION_REQUIRED.md contains reviewed staging/commit commands for the supervisor.
- Private brief/update, read-only Claude review, local DB directories, raw logs and host-specific action file are ignored. Pattern scan found no private-key/API-token/account-identity matches in intended commit files. New SQL migrations preserve earlier files.
- Claude read-only independent review launched through the existing Pro subscription with only Read/Glob/Grep tools; attempt ended with `Execution error` and no findings. Independent review is **not complete**; supervisor Claude review remains required. No other implementation writer was started.

## Final source verification milestone
- 61 intended source/docs/config files independently checked with `git diff --no-index --check /dev/null <file>`: PASS. This covers untracked contents that ordinary git diff omits.
- The old sequential health load probe was replaced with a bounded concurrent, varied-candidate result-lookup runner. It refuses to run without RESULTS_URL and validates candidate identity in responses. Result serving is absent, so it has **not** produced load results.
- No persistent/native test process remains running. No user work or Docker volumes were removed. No local commit was possible because Git index writes are denied.

## Next tasks
1. Finish repeatable live fault runner and interface/invariant checks.
2. Supervisor host build; fix runtime failures and run scenarios 1/2/4/7/10.
3. Add 11/16/5 only if core passes; serving/results and real load last.
4. Update docs/evidence, inspect private/ignored content and diff, make local meaningful commits.

---

## Historical foundation checkpoint (superseded by active status above)

# Foundation checkpoint — stopped for candidate policy review

## Outcome
Local source scaffold exists for payment → allocation → durable event → private admit-card PDF. **A working cross-service vertical slice has not been demonstrated. Minimum assessment completion is not claimed.** The first consequential policy review is accessibility priority versus application-time priority. Scenarios 7 and 10 remain unimplemented. No scoring/publication implementation should begin without reviewing the assumptions in docs/solution.md.

## Files created
- `docs/solution.md` was created first, alongside this checkpoint: requirements matrix, assumptions, ADRs, architecture and scenarios 1/2/4/7/10.
- `src/`: Express service entry point, admissions/payment API, pure allocator, RabbitMQ relay/consumer, leased PDF/QR workers, S3 storage, HTTP gateway simulator, migrations and seed runners.
- `migrations/`: separate admissions, credentials, assessment and simulator SQL migrations; checksum tracking and advisory-lock application. Postgres roles/databases initialized in `infra/init.sql`.
- `compose.yaml`, `Dockerfile`: Postgres, RabbitMQ, Redis, MinIO, three service APIs, independent workers, gateway simulator and React/Vite frontend.
- `tests/`: pure deterministic/randomized domain tests and real HTTP simulator test using in-memory storage.
- `scripts/`: repeatable foundation scenario runner, host worker-kill hook, health probe.
- README, OpenAPI, event/queue catalogue and honest operations limitations.

## Actual commands and results

| Command | Actual result |
|---|---|
| `docker info --format '{{.ServerVersion}}'` | FAIL: sandbox permission denied on OrbStack socket. No bypass attempted. |
| `npm install --ignore-scripts --no-audit --no-fund --offline` | FAIL: required packages absent from npm cache (ENOTCACHED). |
| `npm install --ignore-scripts --no-audit --no-fund --cache .npm-cache --fetch-retries=0 --fetch-timeout=15000` | FAIL: registry DNS unavailable (ENOTFOUND). No lockfile generated. |
| `pg_isready` | No local server responding. No host database modified. |
| `node --test tests/*.test.ts` | 5 pass; HTTP test fails to bind localhost with EPERM. Not an end-to-end pass. |
| `node --test tests/domain.test.ts` | PASS: 5 tests, 150 seeded sequences × 30 steps, deterministic allocation, capacity failure, identity validation, payment monotonicity and accessibility fixture. |
| `docker compose config --quiet` | PASS: Compose model validates without daemon access. |
| Native `node --check` for all 14 backend/script/test TypeScript files | PASS: syntax only, no typechecking or dependency resolution. |
| `git diff --check` | PASS for tracked diff (files are currently untracked; does not validate all new contents). |
| `git check-ignore .assessment/brief.txt .assessment/update.txt` | Both ignored. `git ls-files .assessment` empty. Docker context also excludes private assessment. |

No real throughput, p95, result-day capacity or recovery timing was measured. No Compose startup, migration execution, TypeScript typecheck, Vite build, S3/PDF integration, broker delivery or kill/restart test completed. Frontend has not been visually inspected.

## Important limitations

1. Assessment is a schema/health scaffold. Upload/resume/dedupe, answer keys, scoring, normalisation and publication gate are not implemented.
2. Only payment gateway simulator exists; SMS, WhatsApp, scanning hub and department endpoints do not yet exist.
3. Allocator is demo-sized, worst-case quadratic and synchronous. Database uniqueness is written but not independently exercised. Immutable allocation snapshot rejects newly paid candidates after an existing run; incremental/cancellation workflow is not implemented.
4. Card kill runner is not synchronized to a claimed job; current result cannot prove halfway recovery. Lease fencing/durable jobs need actual crash tests. No bulk/urgent priority queue split exists yet.
5. Demo tokens are fixed fixtures, not production auth; privacy is scoped by candidate lookup but untested across real services. Redis only powers the cache probe. Card download depends on admissions authorization, not an independent read model.
6. Exact package versions exist but installation and image availability are unverified; generate a lockfile after registry access succeeds. Drizzle wraps DB readiness; transactional application SQL and checksum migrations currently use the pg driver directly. Full Drizzle schema/migration tooling is not in place.
7. No commit, push, remote creation, deployment, spending, send, form submission, global setting change or real personal data use occurred. All new source files remain untracked for candidate review.

## Candidate decisions

- Approve or change the provisional allocation policy: within each preference tier, reserve compatible seats for accessibility needs before unconstrained applicants, then application timestamp/ID. This can supersede strict timestamp order. A stronger constrained matching policy may be needed to avoid false insufficient-capacity failures.
- Before scoring implementation, confirm population standard deviation, zero-deviation-to-overall-mean policy and stable candidate-ID final tie break.

## Next steps after review
Run `docker compose up --build -d --wait` in an authorized environment; resolve installation/type/build failures first. Run the documented tests and foundation runner, synchronize a worker kill to a claimed job and inspect persistent state. Then implement capability-bucket allocation/background jobs and scenario 7, followed by versioned scenario 10 with final-key publication barrier. Do not claim minimum completion until all five scenarios pass through actual interfaces.

## Handoff verification (latest)
- `npm run check && npm test && npm run build && docker compose config --quiet`: PASS after the final identity-barrier and callback backpressure changes; **12 tests, 0 failures**.
- Targeted no-index whitespace rechecks for load runner, assessment, broker and admissions: PASS. Private/ignored content check: PASS; no `.assessment` file is tracked.
- Independent Claude attempt ended with `Execution error`; no review findings or pass claimed.
- Active blocker: supervisor must build/run containers and create reviewed local commits outside this restricted sandbox. ACTION_REQUIRED.md contains exact errors and commands. No full minimum, live scenario, result-load, rendering, commit or deadline-guarantee claim.
- All verification child sessions are stopped. No paid resources, cloud/deployment, external messaging, pushes, submissions, global settings, unrelated projects or Docker-volume deletions were used.
