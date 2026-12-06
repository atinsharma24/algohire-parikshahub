# Local result notification slice

The delivery owner implements SMS-first receipt fallback for synthetic result notices. Scenario 13 **passed live** on `453b594` with 12 candidates (see [Live result](#live-result-453b594)). The local simulator accepts fixture candidate references and a fixed generic result-available template. The simulator retains one provider effect for each candidate, result revision and channel. Its operation key includes the fixed `exam-2026` namespace. Supporting another exam requires adding exam identity throughout the result and notice contracts.

## Release and durability

A serving worker polls the committed `result_revisions` schedule against serving's business clock. It enumerates immutable `candidate_results` in pages of 100. Each page's `ResultNoticeDue` outbox event and cursor update commit together. The worker checks the emitted count at completion. Every page carries the source cohort count and identity digest. This works while result lookups are idle.

The delivery consumer validates the serving producer, route and version. Inbox UUID, immutable release metadata and deduplicated candidate intents commit before acknowledgement. Repeating a page under another envelope converges on the same intents. A conflicting release manifest fails. The delivery report compares the complete received identity set with the source digest and reports missing intent count.

The page contract supports cohorts up to 1,000,000, including 900,000. Delivery recounts all received intents for the revision under its release lock after each page. At 100 recipients per page, this is quadratic in cohort size and can bottleneck page ingestion. The count also detects audience overflow before acknowledgement. The recount remains in place pending a measured, transactional replacement that preserves deduplication and overflow detection. Throughput at 900,000 remains unmeasured.

## Manual dead-letter redrive

If `/admin/notices/<revision>` reports missing intents after the release backlog drains, inspect `delivery.dead` for `ResultNoticeDue` pages for that revision. Serving has already advanced its outbox cursor. Correct the consumer failure, then republish each valid original envelope with its original `id`, `traceId` and payload to the `domain` exchange with routing key `serving.ResultNoticeDue`. Publish it as a fresh persistent message without the old retry headers. Confirm that RabbitMQ accepted and routed the publication before acknowledging its dead-letter copy. Leave malformed or conflicting envelopes parked for investigation. Recheck `missingIntents: 0` and `audienceComplete: true` after the consumer catches up. Replaying an already committed envelope is safe because the inbox deduplicates its UUID.

## Delivery and receipts

The delivery worker plans SMS when eligible and consented, otherwise WhatsApp when eligible and consented. Eligibility and consent are checked again at dispatch and fallback. An administrator supplies synthetic eligibility through `/admin/notice-contacts`. A withdrawal committed after a dispatch claim can race an already authorized in-flight request. A later receipt retains evidence of that request.

Each intent serializes its operation and receipt transitions. Channel operations have stable provider keys, a unique candidate/revision/channel constraint, durable HTTP attempt records and fenced completions. A worker commits the attempt before HTTP. A process crash after provider acceptance leaves a recoverable operation. Its retry uses the same provider key. Operational leases last 15 seconds of real database time. Submission timeouts last two seconds. At most five ordinary attempts are made. Rate-limit responses defer work through a shared durable channel throttle and preserve the ordinary retry budget.

Only authenticated positive receipts establish reach. Acceptance, missing receipts and lost HTTP responses retain uncertainty. At the default 60-business-second receipt timeout, an unresolved SMS operation creates one eligible WhatsApp operation. A positive receipt cancels a queued alternate operation. A receipt racing an in-flight alternate can produce cross-channel overlap. Both histories remain. Duplicate receipt IDs converge, conflicting ID reuse fails, and stale submit completions preserve confirmed state. Failed or unconfirmed alternate delivery remains visible in the unreached report.

## Simulator assumptions

The SMS admission ceiling is 100 new accepts in every rolling one-second interval. One locked simulator quota row per channel serializes admissions across all workers. Identical key retries reuse the original acceptance without spending another quota slot. Keys are retained indefinitely. The admin fixture endpoint can reduce the SMS ceiling for scaled experiments. The independent WhatsApp ceiling defaults to an assumed 500/s.

Numeric fixture cohorts silently drop every fiftieth SMS. Arbitrary synthetic references use a deterministic hash bucket. SMS delivery receipts are an explicit simulator assumption. SMS receipts normally arrive immediately. WhatsApp receipts normally arrive 30 business seconds after acceptance. Admin fixtures can select drop, rejection, delayed receipt, lost first submit acknowledgement or a three-real-second submit response. Deliveries and silent drops return identical acceptance responses. The application never reads provider truth or fixture tables. Each positive receipt is delivered twice under the same UUID, and transport failure leaves it pending for retry.

All notice HTTP targets are restricted in code to local HTTP service roots. Admin oracle endpoints expose synthetic provider truth for verification. The simulator stores fixture references without telephone numbers, marks or credentials. The generic template directs the candidate to the authenticated result interface.

## Local entry points

`OWNER=serving MODE=notice-release` runs the release sweep. `OWNER=delivery MODE=consumer` receives released pages. `OWNER=delivery MODE=delivery` runs dispatch and fallback. `OWNER=delivery PORT=3005` runs the delivery API inside Compose. Use `PORT=3006` if running that API directly on the host. `OWNER=simulator MODE=notice-simulator PORT=3011` runs the independent notice simulator and callback loop. Each process uses its owner's `DATABASE_URL` and runs `npm run migrate` first. Existing serving relay and broker are required for the live release path.

Compose publishes the delivery API on `127.0.0.1:3006` and uses `http://delivery:3005` inside the project. Credentials QR uses host port 3005. Fresh database initialization creates the isolated delivery role and database. For a retained database, the supervisor applies `infra/add-delivery.sql` with `psql -v ON_ERROR_STOP=1` before delivery migration. Existing payment simulator routes and tables retain their contracts.

Configure `NOTICE_SIMULATOR_URL` on delivery and `DELIVERY_URL` on the notice simulator with local service URLs. `NOTICE_RECEIPT_SECONDS` defaults to 60 and accepts 1–3600 seconds. The normal admin and internal synthetic authentication tokens apply. `/admin/notice-ledger` exposes operations, HTTP attempts, receipts and armed crash evidence. `/admin/notices/1` reconciles the revision's audience and unreached candidates. An optional ISO `cutoff` query retains the distinction between confirmation known at cutoff and later confirmation. `deliveredAt` records provider truth separately from `confirmedAt` observation time. Operation details show current retained history.

Serving and delivery use `/admin/clock` with an ISO `at`. The notice simulator uses `/admin/notice-clock`. Advance all three monotonically when running a scaled fixture. Real operational leases and callback transport backoff continue to use database wall time. Ordinary dispatch deferrals and receipt deadlines use business time. A frozen clock must advance through retry slots as well as release and receipt deadlines.

## Verification commands

The socket-free contract tests run with the following command.

```sh
node --import tsx --test tests/notices.test.ts
```

The native driver creates a fresh PostgreSQL cluster under a temporary directory and runs the core tests against fresh isolated schemas. It stops its own server and retains its directory. Set `PG_BIN` when PostgreSQL executables are outside PATH. The core suite checks release gating, a 10,001-recipient release followed by a second revision, repeated pages and manifests, two claimers, receipt-before-response, stable provider retries, timeout fallback, unsent fallback cancellation, exact reach and overlap, conflicting receipt IDs, cutoff reconstruction, a 200-recipient rolling cap with four drops, unreachable recipients, consent withdrawal, a 15-second real lease reclaim and retry-budget accounting. Its calls use the actual PostgreSQL core functions directly.

```sh
PG_BIN=/opt/homebrew/opt/postgresql@16/bin npm run test:notices:native
```

An explicitly supplied disposable database can run the same test directly. The test creates and removes only its own randomly named schemas. Without `NOTICE_TEST_DATABASE_URL` this PostgreSQL test is explicitly skipped.

```sh
NOTICE_TEST_DATABASE_URL=postgres://local-test-owner@127.0.0.1:5432/local-test-db \
  node --import tsx --test tests/integration/notices.test.ts
```

The live runner requires a fresh twelve-candidate namespace with scenario 12 prepared through its T−1ms phase, and the notification processes already running. Start the delivery worker under a local supervisor that restarts a SIGKILL. Two delivery workers can run against the same owner database. The runner deliberately kills one worker after a committed provider acceptance, then waits for its real lease recovery before advancing business time. It checks all twelve result lookups before and after release, one seeded silent drop, delayed receipts, lost and slow submit acknowledgements, two fallback operations, twelve confirmed recipients and one cross-channel overlap. The nine-candidate core test covers receipt arrival between fallback planning and dispatch. The live runner gives candidate 3's receipt at T+59s to make the HTTP choreography deterministic.

```sh
./scripts/verify-notices.sh
```

The dedicated driver uses a fresh `ph-serving-` project with host ports disabled. It runs the baseline, then `12 prepare`, then `13` immediately. Run `./scripts/verify-serving.sh ph-serving-outage-<unique-id>` separately for the scenario 12 outage and load proof. Each driver writes `git-sha.txt`, `git-status.txt`, `run.log`, `services.log`, `exit-code.txt` and the prepared revision under `docs/evidence/serving-host/<project>/`. The status records the first failing run command, or a cleanup or logging failure after a successful run. The scenario 13 gate requires exit code 0 and an output record with `executedPass:true`, `sameChannelDuplicates:0`, `finalConfirmed:12` and `unreached:[]`.

The live twelve-recipient fixture stipulates consent and eligibility on both channels and deliberately overrides one drop. Missing SMS receipts trigger fallback after 60 business seconds under the assumption that delivered SMS generate receipts. A candidate without eligible WhatsApp fallback can remain unreached. A late SMS receipt can arrive after WhatsApp succeeds, as it does for `demo-2`. The exact 2% and rolling ceiling use a separate 200-recipient core fixture. SMS-first tests the specified SMS cap and silent-drop behavior. At 100/s, SMS alone can accept 180,000 notices in 30 minutes and needs 150 minutes for 900,000. The assumed 500/s WhatsApp quota and scaled fixtures provide no production capacity measurement. Capacity-aware parallel overflow, a 9,000-recipient pipeline run, broker restart proof and a callback acknowledgement-loss run remain pending.

## Integration handoff

Shared edits are confined to `compose.yaml`, `infra/init.sql`, `package.json`, `scripts/scenario.ts`, `src/db.ts`, `src/main.ts`, `src/broker.ts` and `src/runtime-api.ts`. The serving API and assessment/card implementations have no source edits. New migrations use delivery `0001`, serving `0003_notice_release` and simulator `0003_notices`. Check these migration slots against concurrent branches.

Preserve the notification owner, modes, broker binding and `ResultNoticeDue` handler when combining changes to main/broker. Serving's release sweep must use any updated superseding-schedule visibility predicate introduced by the integration branch. This base has immutable fixed schedules. A future withdrawal or replacement schedule needs the same gating in both lookup and notice sweep.

The scenario 12 outage driver runs the isolated PostgreSQL notification suite in fresh schemas under the delivery role. An earlier notification-branch host run passed all six PostgreSQL checks, then stopped at the scenario 12 project-name guard before scenario 13 could run. This is a historical result.

## Live result (`453b594`)

`./scripts/verify-notices.sh` in fresh project `ph-serving-release-n13-1830` exited 0. Baseline scenarios 1/2/4/7/10/11 passed. Scenario 12 ran its **preparation phase only**: revision 1, 12 rows, publish at 13:05Z. Scenario 13 (`notice12-v1`) results:

| Measure | Value |
|---|---|
| Candidates / SMS accepted | 12 / 12 |
| Seeded silent SMS drops | 1 (forced) |
| WhatsApp accepted (fallback) | 2 |
| Provider deliveries | 13 |
| Confirmed at cutoff / final | 10 / 12 |
| Unreached | none |
| Same-channel duplicates | 0 |
| Cross-channel overlap | 1 (`demo-2`) |
| Real lease reclaim | yes |
| Elapsed | 120 business s, 17.8 wall s |

Raw `run.log`, `services.log` and the prepared revision stay local. Their SHA-256 hashes are in the sanitized notification record. Scenario 13’s live pass remains on `453b594`, where scenario 12 reached preparation only. The separate `e50cd50` portless regression passed the scenario 12 outage and result load. The exact 2% rate and the rolling cap come from the separate 200-recipient core fixture. SMS-first needs about 150 minutes for 900,000, and adaptive overflow and a production-scale notification SLA remain open. [Notification evidence](evidence/notification-host-verified.json) · [Final regression evidence](evidence/final-host-verified.json)
