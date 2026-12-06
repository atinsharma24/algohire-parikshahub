# Validation ledger and integration limits

Each result applies to the source and environment in its evidence record. Scenario 12 in the integrated source awaits a fresh host run.

| Evidence | Actual result | Limits |
|---|---|---|
| [Host baseline 7a614c5](../evidence/baseline-7a614c5.json) | Typecheck, 13 unit, 4 integration, build; scenarios 1/2/4/7/10/11 on 12 synthetic candidates | Historical v1; scenario 2 rerunJob was null, so it did not prove live recomputation. No publication/load proof |
| [Allocation final native](../evidence/allocation-final.json) | Typecheck, 18 unit, 7 native integration; real verification worker, tamper negatives, stored-v1 and blocked-plan recovery | Precedes current isolation fix; isolated native PostgreSQL, no Docker/broker. Does not validate serving |
| [Initial verification proof](../evidence/allocation-verification-step1.json) | 13 unit, 5 native integration with durable good/bad hashes | Earlier allocation step, superseded by final allocation evidence |
| [Pure planner benchmark](../evidence/allocation-benchmark.json) | 10,000 candidates/slots in 18.518ms; about 540,016 candidates/s; heap 17,677,240 bytes | Friendly first-choice fixture only; no contention, DB activation, end-to-end or 900k claim |
| Historical serving extension ([source manifest](../evidence/serving-local-verification.json)) | Native 16 unit and 7 integration on PostgreSQL 16. Host typecheck, 16 unit, 7 integration on PostgreSQL 17, build and retained 1/2/7/10 passed | Scenario 12 prepare failed HTTP 409 after immutable test-key pollution. The host stopped before broker projection, scoring shutdown and result load |
| [Earlier immutability review](../evidence/test-isolation-review.json) | Typecheck and 15 socket-free tests passed | CLI IPC and native loopback denied. PostgreSQL regression awaited execution |
| [Current integrated serving](../evidence/serving-integration.json) | Typecheck, web build, 18 socket-free tests, shell syntax, static Compose and OpenAPI checks passed. Mocked HTTP and CLI runs exercised the driver, load validator, failure cleanup and namespace refusal | Full unit command had 18 passes and 3 loopback failures. Native harness blocked before startup. Mocks establish script behavior only. Fresh PostgreSQL, broker, release/outage and measured load remain pending |
| [Credentials scenario 5](0019-credentials-authority.md) | `feature/card-reissue` diff from `2163c7c`. Typecheck, web build, 20 socket-free tests including two PNG checks, and static wiring checks passed | `npm test` hit a denied `tsx` IPC listener. Direct Node test execution hit three existing HTTP/S3 loopback failures. The native harness was blocked before service startup and a socket-free PostgreSQL bootstrap was denied shared memory. Live scenario 5, real Redis, broker and worker outage evidence remain pending |

## Card recovery on `fix/card-recovery` — 6 December 2026

[Recovery evidence](../evidence/card-recovery.json) records the source hashes and exact limits. Typecheck, web build, OpenAPI YAML parsing and whitespace checks passed. All 23 unit tests passed with approved local listener access after the sandbox blocked three HTTP/S3 listeners. The native harness passed 18 shared integration tests plus the Credentials recovery test (19 total, no skips) against fresh temporary PostgreSQL 16.15 and private S3. Its children shut down on completion; no Docker project or other worktree was changed. The raw native log is retained locally and ignored by Git, so its recorded hash alone is not repository-verifiable evidence.

The Credentials test exhausts initial and photo-reissue retries, recovers via the administrator HTTP route with unchanged photo inputs, and checks concurrent duplicates, authentication, key validation/conflicts, priority, old QR invalidity and lease/version/withdrawal fences. The cache race uses a Redis double. Fresh isolated Compose scenario 5, RabbitMQ, real Redis and the combined scenario/publication/load gates remain supervisor host requirements; this native pass does not establish those results.

## Allocation proof retained

Final native negative checks independently changed actual assignments, stored output hash and an unused slot's canonical input. Each verification became dead with durable mismatch evidence, then passed again after restoration. Stored v1 is tested with a fixture where v2 would differ. Staged scribe shortage, identical-input deduplication, absence of initial activation/events, added capacity and subsequent verification pass. Independent individual-seat oracles test feasibility/maximum cardinality; witnesses validate neighborhood demand/capacity. These are existing results in allocation-final.json, not new runs here.

Historical final commands: `npm run check` exit 0; `npm test` 18/18; `node --import tsx scripts/native-verify.ts` 7/7, nativeIntegrationPassed:true, containers:false, brokerTested:false. Earlier free-first checks used 2,000 contended frozen-v1 fixtures before enabling v2. Full local stdout/stderr logs are ignored; the structured evidence preserves the relevant hashes and counts. Expected immutable-record and owner-permission rejections in prior native logs were negative assertions, not failures.

The original isolated work began at 7a614c5. Offline dependency installation failed ENOTCACHED; existing local dependencies were copied without changing the original checkout. Prior native execution used new temporary PostgreSQL and S3 processes, no Docker. The integrated native harness keeps allocation verification and adds serving migrations, provisioning checks, publication and projection integration tests. It uses an isolated SCRAM loopback PostgreSQL cluster and ephemeral S3 server. The current sandbox denied its initial loopback probe, before either service started.

## Remaining gates and operational limits

The integrated source preserves admissions migrations 0004/0005, allocation v2 and verification in the same release. The fresh host driver runs minimum scenarios 1/2/4/7/10/11 after database tests in one namespace, then runs scenario 12 and validated `/result` load. Scenario 2 must show a non-null verification job and `matches:true`. Historical v1 hashes can differ from v2 on a contested cohort. [Host runbook](../publication.md)

Use a new project for each timed release. The rollback fix leaves existing immutable key fixtures in place. Scenario 16 needs a separate namespace because its key and corrupt-image identity conflict with scenario 12's cohort and valid latest-key guard.

Runtime tests still create unique committed job, outbox, poison-alert and S3 fixtures. The count/max rollback regression assumes no concurrent key registration. Its independent observer tests MVCC visibility and clean rollback. The added publication negative control checks that an unscored higher key blocks publication and enqueues no job. [Test isolation](0011-testing-clock.md)

No contended scale or 900k activation measurement exists. Latest-first sorting and occupant BFS may be expensive; allocation holds source SHARE locks and writes outbox events individually in one large transaction without heartbeat. Payment lock time, host failure, delivery throughput and large-cohort memory are unmeasured. One frozen cohort and explicit slot capacity only; no shift balancing, incremental activation or cancellation.

No public result-load measurement, notification delivery or full Strong/Outstanding claim. The notification review attempt produced no validated findings; roadmap receipt/fallback design has no execution evidence. No private source material, raw agent report or personal data is included in this ledger.

## Handoff

Serving was applied from the verified historical manifest. All 14 pre-existing migrations, the allocation/scoring source, immutability rollback fix and prior evidence were checked byte-for-byte. Only the combined-source report contains current verification. Joint rank, comparator versioning and zero-SD anomaly reporting are deferred until serving runtime verification is green. The remaining implementation gates stay with the supervisor.
