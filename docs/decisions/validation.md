# Validation ledger and integration limits

Evidence is scoped to the source and environment tested. A historical PASS does not validate an unmerged extension or this new test change.

| Evidence | Actual result | Limits |
|---|---|---|
| [Host baseline 7a614c5](../evidence/baseline-7a614c5.json) | Typecheck, 13 unit, 4 integration, build; scenarios 1/2/4/7/10/11 on 12 synthetic candidates | Historical v1; scenario 2 rerunJob was null, so it did not prove live recomputation. No publication/load proof |
| [Allocation final native](../evidence/allocation-final.json) | Typecheck, 18 unit, 7 native integration; real verification worker, tamper negatives, stored-v1 and blocked-plan recovery | Precedes current isolation fix; isolated native PostgreSQL, no Docker/broker. Does not validate serving |
| [Initial verification proof](../evidence/allocation-verification-step1.json) | 13 unit, 5 native integration with durable good/bad hashes | Earlier allocation step, superseded by final allocation evidence |
| [Pure planner benchmark](../evidence/allocation-benchmark.json) | 10,000 candidates/slots in 18.518ms; about 540,016 candidates/s; heap 17,677,240 bytes | Friendly first-choice fixture only; no contention, DB activation, end-to-end or 900k claim |
| Separate unmerged serving extension | Prior native: 16 unit/7 integration on PG16, no broker. Host: typecheck, 16 unit/7 integration on PG17, build and retained 1/2/7/10 passed | Host scenario 12 prepare **FAILED HTTP 409** latest-key gate after immutable test-key pollution. Scoring-down and /result load did not run |
| [Current test/documentation review](../evidence/test-isolation-review.json) | Typecheck exit 0; 15 socket-free allocation/scoring tests pass | npm test CLI IPC and native harness loopback probe fail listen EPERM. New PostgreSQL isolation regression not executed; no escalation or bypass |

## Allocation proof retained

Final native negative checks independently changed actual assignments, stored output hash and an unused slot's canonical input. Each verification became dead with durable mismatch evidence, then passed again after restoration. Stored v1 is tested with a fixture where v2 would differ. Staged scribe shortage, identical-input deduplication, absence of initial activation/events, added capacity and subsequent verification pass. Independent individual-seat oracles test feasibility/maximum cardinality; witnesses validate neighborhood demand/capacity. These are existing results in allocation-final.json, not new runs here.

Historical final commands: `npm run check` exit 0; `npm test` 18/18; `node --import tsx scripts/native-verify.ts` 7/7, nativeIntegrationPassed:true, containers:false, brokerTested:false. Earlier free-first checks used 2,000 contended frozen-v1 fixtures before enabling v2. Full local stdout/stderr logs are ignored; the structured evidence preserves the relevant hashes and counts. Expected immutable-record and owner-permission rejections in prior native logs were negative assertions, not failures.

The original isolated work began at 7a614c5. Offline dependency installation failed ENOTCACHED; existing local dependencies were copied without changing the original checkout. Prior native execution used new temporary PostgreSQL and S3 processes, no Docker. The harness uses a unique short temporary socket directory. Current sandbox socket restrictions prevent a new native run; earlier approved execution does not authorize escalation for this task.

## Remaining gates and operational limits

Integrate admissions migrations 0004/0005, allocation API/worker, allocation-verification-worker and scenario runner as one release. Run a fresh isolated host namespace with scenarios 1/2/4/7/10/11 after integration. Scenario 2 must show a non-null verification job and matches:true. Historical v1 hashes need not equal a newly contested v2 fixture. Scenario 3 remains future work. Serving requires its own separate integration and failed-scenario rerun; preserve its owner changes separately.

An already polluted immutable assessment database is not repaired by the test fix. Do not weaken latest-key checks, delete fixture history or reset volumes. Use a new namespace for the next proof. Scenario 16 needs its own namespace: it introduces key 16 and a corrupt-image identity which can conflict with retained scenario 7 and legitimately block v2 publication. Fresh synchronized fault demonstrations for 4/11 also need new namespaces. This task ran no shared Docker commands.

Runtime tests still create unique committed job/outbox/poison-alert fixtures and a unique S3 object; these are not fully isolated. See [ADR 0011](0011-testing-clock.md). The new count/max observer regression assumes no concurrent real key registration. It tests MVCC visibility and rollback, not cleanup of old pollution.

No contended scale or 900k activation measurement exists. Latest-first sorting and occupant BFS may be expensive; allocation holds source SHARE locks and writes outbox events individually in one large transaction without heartbeat. Payment lock time, host failure, delivery throughput and large-cohort memory are unmeasured. One frozen cohort and explicit slot capacity only; no shift balancing, incremental activation or cancellation.

No public result-load measurement, notification delivery or full Strong/Outstanding claim. The notification review attempt produced no validated findings; roadmap receipt/fallback design has no execution evidence. No private source material, raw agent report or personal data is included in this ledger.

## Handoff

All edits are in this worktree; original checkout, shared services, account policies, history and remotes were left unchanged. A previous allocation commit attempt could not create Git's linked-worktree index.lock within the sandbox. No new Git write was attempted here. Supervisor should review this diff and commit from an authorized environment. Fresh database integration remains required; a whitespace/link review is not a substitute for it.
