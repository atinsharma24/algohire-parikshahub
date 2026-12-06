# Validation ledger and integration limits

Each result applies to the source and environment in its evidence record. See [release status](#release-status) for the latest host and UI results and [host load results](#host-load-results) for the per-stage measurements. Earlier records are retained below.

| Evidence | Actual result | Limits |
|---|---|---|
| [Host baseline 7a614c5](../evidence/baseline-7a614c5.json) | Typecheck, 13 unit, 4 integration, build; scenarios 1/2/4/7/10/11 on 12 synthetic candidates | Historical v1; scenario 2 rerunJob was null, so it did not prove live recomputation. No publication/load proof |
| [Allocation final native](../evidence/allocation-final.json) | Typecheck, 18 unit, 7 native integration; real verification worker, tamper negatives, stored-v1 and blocked-plan recovery | Precedes current isolation fix; isolated native PostgreSQL, no Docker/broker. Does not validate serving |
| [Initial verification proof](../evidence/allocation-verification-step1.json) | 13 unit, 5 native integration with durable good/bad hashes | Earlier allocation step, superseded by final allocation evidence |
| [Pure planner benchmark](../evidence/allocation-benchmark.json) | 10,000 candidates/slots in 18.518ms; about 540,016 candidates/s; heap 17,677,240 bytes | Friendly first-choice fixture only; no contention, DB activation, end-to-end or 900k claim |
| Historical serving extension ([source manifest](../evidence/serving-local-verification.json)) | Native 16 unit and 7 integration on PostgreSQL 16. Host typecheck, 16 unit, 7 integration on PostgreSQL 17, build and retained 1/2/7/10 passed | Scenario 12 prepare failed HTTP 409 after immutable test-key pollution. The host stopped before broker projection, scoring shutdown and result load |
| [Earlier immutability review](../evidence/test-isolation-review.json) | Typecheck and 15 socket-free tests passed | CLI IPC and native loopback denied. PostgreSQL regression awaited execution |
| [Earlier serving integration](../evidence/serving-integration.json) | Typecheck, web build, 18 socket-free tests, shell syntax, static Compose and OpenAPI checks passed. Mocked HTTP and CLI runs exercised the driver, load validator, failure cleanup and namespace refusal | Full unit command had 18 passes and 3 loopback failures. Native harness blocked before startup. The release status below records the later PostgreSQL, broker, outage and load results |
| [Credentials scenario 5](0019-credentials-authority.md) | `feature/card-reissue` diff from `2163c7c`. Typecheck, web build, 20 socket-free tests including two PNG checks, and static wiring checks passed | `npm test` hit a denied `tsx` IPC listener. Direct Node test execution hit three existing HTTP/S3 loopback failures. The native harness was blocked before service startup and a socket-free PostgreSQL bootstrap was denied shared memory. Live scenario 5, real Redis, broker and worker outage evidence remain pending |

## Card recovery on `fix/card-recovery` — 6 December 2026

[Recovery evidence](../evidence/card-recovery.json) records the source hashes and exact limits. Typecheck, web build, OpenAPI YAML parsing and whitespace checks passed. All 23 unit tests passed with approved local listener access after the sandbox blocked three HTTP/S3 listeners. The native harness passed 18 shared integration tests plus the Credentials recovery test (19 total, no skips) against fresh temporary PostgreSQL 16.15 and private S3. Its children shut down on completion; no Docker project or other worktree was changed. The raw native log is retained locally and ignored by Git, so its recorded hash alone is not repository-verifiable evidence.

The Credentials test exhausts initial and photo-reissue retries, recovers via the administrator HTTP route with unchanged photo inputs, and checks concurrent duplicates, authentication, key validation/conflicts, priority, old QR invalidity and lease/version/withdrawal fences. The cache race uses a Redis double. The administrator recovery path has a native pass, and the isolated Credentials suite was skipped in the final portless run. Separate host results cover scenario 5 and the combined scenario/publication/load gates.

## Allocation proof retained

Final native negative checks independently changed actual assignments, stored output hash and an unused slot's canonical input. Each verification became dead with durable mismatch evidence, then passed again after restoration. Stored v1 is tested with a fixture where v2 would differ. Staged scribe shortage, identical-input deduplication, absence of initial activation/events, added capacity and subsequent verification pass. Independent individual-seat oracles test feasibility/maximum cardinality; witnesses validate neighborhood demand/capacity. These are existing results in allocation-final.json, not new runs here.

Historical final commands: `npm run check` exit 0; `npm test` 18/18; `node --import tsx scripts/native-verify.ts` 7/7, nativeIntegrationPassed:true, containers:false, brokerTested:false. Earlier free-first checks used 2,000 contended frozen-v1 fixtures before enabling v2. Full local stdout/stderr logs are ignored; the structured evidence preserves the relevant hashes and counts. Expected immutable-record and owner-permission rejections in prior native logs were negative assertions, not failures.

The original isolated work began at 7a614c5. Offline dependency installation failed ENOTCACHED; existing local dependencies were copied without changing the original checkout. Prior native execution used new temporary PostgreSQL and S3 processes, no Docker. The integrated native harness keeps allocation verification and adds serving migrations, provisioning checks, publication and projection integration tests. It uses an isolated SCRAM loopback PostgreSQL cluster and ephemeral S3 server. The current sandbox denied its initial loopback probe, before either service started.

## Remaining gates and operational limits

The integrated source preserves admissions migrations 0004/0005, allocation v2 and verification in the same release. The fresh host driver runs Minimum scenarios 1/2/4/7/10 and Strong scenario 11 after database tests in one namespace, then runs scenario 12 and validated `/result` load. Scenario 2 must show a non-null verification job and `matches:true`. Historical v1 hashes can differ from v2 on a contested cohort. [Host runbook](../publication.md)

Use a new project for each timed release. The rollback fix leaves existing immutable key fixtures in place. Scenario 16 needs a separate namespace because its key and corrupt-image identity conflict with scenario 12's cohort and valid latest-key guard.

Runtime tests still create unique committed job, outbox, poison-alert and S3 fixtures. The count/max rollback regression assumes no concurrent key registration. Its independent observer tests MVCC visibility and clean rollback. The added publication negative control checks that an unscored higher key blocks publication and enqueues no job. [Test isolation](0011-testing-clock.md)

No contended scale or 900k activation measurement exists. Latest-first sorting and occupant BFS may be expensive; allocation holds source SHARE locks and writes outbox events individually in one large transaction without heartbeat. Payment lock time, host failure, delivery throughput and large-cohort memory are unmeasured. One frozen cohort and explicit slot capacity only; no shift balancing, incremental activation or cancellation.

The result-load measurements use a small local cohort. Notification delivery uses only synthetic contacts and local simulators. Full Strong/Outstanding coverage remains outside the verified scope.

## Handoff

Serving was applied from the verified historical manifest. All 14 pre-existing migrations, the allocation/scoring source, immutability rollback fix and prior evidence were checked byte-for-byte. Only the combined-source report contains current verification. Joint rank, comparator versioning and zero-SD anomaly reporting are deferred until serving runtime verification is green. The remaining implementation gates stay with the supervisor.


## Host evidence and notification integration, 6 December

The [timed-serving evidence](../evidence/serving-host-verified.json) records a passing scenario 12 and zero-error load with assessment stopped on `2163c7c`. The [Strong scenario gates](../evidence/strong-scenario-gates.json) record the earlier live urgent reissue and corrupt-sheet isolation. A later Strong host regression repeated the outage and load checks, with 15 integration passes and 4 skips. That later log omitted the Git SHA.

The notification-branch host run passed 27 unit tests, all six PostgreSQL notification checks and baseline scenarios 1, 2, 4, 7, 10 and 11. Its project name failed scenario 12 preparation before scenario 13 ran. The integrated driver validates the `ph-serving-` prefix and runs `all`, `12 prepare` and `13` in one fresh project. The scenario 12 outage driver uses a separate project and includes the PostgreSQL notification suite. [Historical notification evidence](../evidence/notification-local-verification.json) · [Host commands](../notifications.md)

In the release worktree, typecheck, web build, static config checks and 26 socket-free unit tests passed, including the six notification tests. Three existing HTTP and S3 tests hit loopback `EPERM`, and the native PostgreSQL harness hit shared-memory `EPERM` during `initdb`. Fresh integrated broker, HTTP and outage evidence remains pending.

The corrective notification patch passed typecheck and nine notification unit tests, including the 900,000-recipient contract, the throttle race and dispatch after a claim error. Shell stubs confirmed phase ordering, SHA capture and propagation of a scenario failure even when cleanup fails. The current PostgreSQL run stopped at `initdb` because the sandbox denied shared memory, and the approval request failed. The new large-release and retry-budget SQL checks were still waiting to run in that sandbox. Scenario 13 was unproven at that point; see below.

## Release status

On 6 December, the portless host regression and separate card benchmark both exited 0 on `e50cd50a434afd4989f0ab3169d33441f56bf3c1`. The release documentation uses the sibling worktree’s regression artifacts and the raw host logs. Host coverage across checkpoints is 5/5 Minimum (1, 2, 4, 7, 10) and 5/7 additional Strong (5, 11, 12, 13, 16).

| Evidence | Actual result | Limits |
|---|---|---|
| [Scenario 13 live](../evidence/notification-host-verified.json), `453b594`, `ph-serving-release-n13-1830` | Exit 0. Baseline 1/2/4/7/10/11 passed (`matches:true`). Scenario 12 preparation passed. Scenario 13: 12 candidates and 12 SMS accepts, one forced drop, 2 WhatsApp, 13 deliveries, 10 confirmed at cutoff and 12 at the end, none unreached, 0 same-channel duplicates, 1 cross-channel overlap (`demo-2`), real lease reclaim | Scenario 12 ran preparation only. 12 synthetic candidates. The exact 2% rate is tested separately. No 900k SLA; snapshot capped at 10,000; adaptive overflow deferred. Raw logs are local and recorded by SHA-256 |
| [Scenario 12 outage and load](../evidence/serving-host-verified.json), `2163c7c` | 21 unit; 7 integration with 3 skips. Scenarios 1/2/4/7/10/11. Outage with seven assessment processes stopped; 24 lookup assertions; 0 load errors at concurrency 1–200 | 12 warm rows, one shared host. Separate from the scenario 13 run |
| [Separate scenario gates](../evidence/strong-scenario-gates.json), `04243b7` | Strong scenarios 5 and 16 and Minimum scenario 7 passed in separate fresh projects | Scenario 5 and 16 retain this checkpoint as their host proof |
| Portals, `e50cd50` | Combined focused run passed 19/19 and the build passed. The supervisor also reported four mocked staff browser regressions | Focused and mocked evidence. The mocked candidate browser run remained pending at this checkpoint |
| [Portless host regression](../evidence/final-host-verified.json), `e50cd50`, `ph-serving-final-outage-1841` | Exit 0. Typecheck, 52/52 unit, 24/28 integration, build, and scenarios 1/2/4/7/10/11 passed. Scenario 2 recorded `matches:true`. Scenario 12 passed 24 lookups at T and T+60s with seven Assessment processes stopped | Three isolated Allocation tests and one isolated Credentials test skipped, zero failed. Result load used 12 warm synthetic records |
| [Host card benchmark](../evidence/card-load-host-verified.json), `e50cd50`, `ph-card-load-final-1843` | Exit 0, 425,966 successes and zero errors over five authenticated status stages and five PDF stages. Timed downloads matched the expected candidate PDF digests | 12 warm synthetic candidates on one shared local host. Cache hits were unmeasured |
| UI-only follow-up, `da75601` | Typecheck, build and 21/21 focused tests passed. Atin reported live desktop Chrome passes for candidate switching, QR clearing, navigation, pending state and admin overview. The favicon 404 was cosmetic | Later full host regression and isolated native verification passed; populated and mutating browser flows remain unverified |

Scenarios 3 (cancellation) and 9 (objections/refunds) and Outstanding tier work remain outside the implemented scope. Production capacity for 900,000 candidates remains unverified. The walkthrough has been recorded (2 min 44.5 sec). Deployment is waived. The public repository and Drive viewer link require final handoff verification.

### Host load results

The results below use closed-loop 10-second stages on `e50cd50` with 12 warm synthetic candidates on a shared local host. Result bodies matched prepared candidate records. Card preflight checked identity and stable per-candidate SHA-256 digests, and timed PDF downloads matched those digests. Both ramps had zero errors. These are local measurements with a small working set. Production traffic, cold starts, WAN behavior and failover were outside these runs.

| Concurrency | Result RPS | Result p95 (ms) | Card status RPS | Card status p95 (ms) | PDF RPS | PDF p95 (ms) | PDF MB/s |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 1,994 | 1.29 | 1,856 | 1.58 | 1,197 | 2.09 | 3.56 |
| 10 | 8,372 | 3.03 | 6,646 | 4.12 | 4,647 | 4.89 | 13.82 |
| 25 | 7,335 | 7.42 | 2,854 | 21.56 | 4,845 | 10.42 | 14.41 |
| 50 | 7,986 | 12.35 | 5,837 | 19.78 | 4,787 | 21.80 | 14.24 |
| 100 | 7,527 | 26.28 | 5,149 | 44.83 | 4,746 | 37.83 | 14.11 |
| 200 | 8,936 | 35.72 | — | — | — | — | — |

Totals were 421,701 successful result requests across six stages and 425,966 successful card requests across ten stages. RPS is rounded to whole requests per second. [Result evidence](../evidence/final-host-verified.json) · [Card evidence](../evidence/card-load-host-verified.json)

## Latest source checks

- [Full host regression on `da75601`](../evidence/latest-host-verified.json): exit 0, 54 unit tests, 24 integration tests and four isolated skips, build, baseline scenarios 1/2/4/7/10/11 and scenario 12 (seven Assessment processes stopped, 24 result assertions). Six stages: 409,333 successful result requests, zero errors; peak 9,343/s at concurrency 25. Native isolated suites passed 18 and 2 tests; this overlaps with the Docker tests and is not a unique-test total.
- [UI polish `f85f3fd`](../evidence/frontend-polish.json): 22 focused tests, typecheck and build passed. Browser QA on the preceding source covered desktop/mobile, keyboard, offline recovery, authorization and empty/invalid staff states. Populated/mutating flows and polish browser recheck remain unverified.

## Frozen submission evidence (`c94f6c5`)

Final host regression exit 0: 55 unit, 25 integration, 5 isolated skips. Separate native verification exit 0: 20 + 2 passes with no skips. Baseline scenarios 1/2/4/7/10/11 and Scenario 12 passed; 24 publication assertions held with seven Assessment processes stopped. Six result stages returned 473,732 successful requests with zero errors; peak 9,677/s. The populated demo also passed Scenario 13 (12 eventual confirmations, 10 at cutoff, zero same-channel duplicates). The recorded Scenario 4 passed on the same source: actual `fault.kill` after PDF upload, two attempts, 12 cards. The interactive helper cleanup exited nonzero; no clean helper-exit claim. [Structured evidence](../evidence/frozen-release-verified.json). All measurements are local scaled fixtures.
