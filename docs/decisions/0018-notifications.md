# ADR 0018: Receipt-based notification fallback

Status **Local simulator slice implemented; scenario 13 live PASS on `453b594` (12 candidates)**. Updated 6 December 2026.

## Context

Vendor acceptance leaves delivery uncertain. The approved scope permits local synthetic SMS and WhatsApp simulation with zero spend. Scenario 13 requires evidence of reach and one effect per notice on each channel.

## Decision

A serving-owned sweep emits restartable pages only from committed visible result schedules. Each cursor commits with its outbox page. Delivery owns inbox deduplication, immutable release manifests, candidate/revision intents, channel operations, attempts, receipt evidence and unreached accounting. Unique operations use stable provider keys scoped to exam-2026, candidate, revision, channel and the generic result template.

Plan SMS first and create eligible WhatsApp fallback after missing positive receipt evidence. Check synthetic eligibility and explicit consent at planning, dispatch and fallback. Cancel queued alternates when a positive receipt arrives. Preserve cross-channel overlap when a late receipt races a submitted fallback. Confirmed state survives stale completions and duplicate callbacks. Operations retry under real 15-second leases with fenced completion and stable provider keys. HTTP 429 defers through a durable shared throttle while preserving the ordinary attempt budget.

The independent local simulator enforces a shared rolling 100 SMS/s ceiling and a configurable assumed WhatsApp quota. Every fiftieth numeric-fixture SMS silently drops. Positive receipts, delayed receipts, duplicate callbacks, lost submission acknowledgement, slow responses and explicit rejection are reproducible fixture inputs. Provider idempotency keys persist indefinitely. Only authenticated positive receipts establish reach. SMS receipt availability is an explicit simulator assumption.

Business clocks control publication, simulator slots, dispatch deferrals and receipt deadlines. Real clocks control leases, request timeouts and callback transport retries. The report exposes exact cohort completeness, confirmed and unreached identities, uncertainty, failures and later receipt evidence at a supplied business cutoff.

## Consequences

This implements the user's approved local simulator scope. Any change to real accounts, connected services, outreach channels or account workflow policy still requires the standing explicit approval. Synthetic contact fixtures carry candidate references and consent without real phone numbers.

One logical effect per channel depends on provider key retention and deduplication. Missing receipts can lead to overlap across channels. A consent withdrawal after a committed dispatch claim can race the in-flight request. A candidate without any eligible route remains in the unreached report. A future exam requires exam identity in the entire notice contract.

The base serving schedule has immutable prepared revisions and an atomic clock-based visibility predicate. Integration of superseding schedules must update the notice sweep to the same predicate. Capacity-aware parallel overflow remains deferred. At 100 SMS/s, 900,000 accepts take 150 minutes. The 30-minute target needs independent alternate-channel capacity evidence.

## Validation evidence

Typecheck and web build passed. Six new socket-free contract and report tests passed. The full unit run completed 24 passes and three existing local-listener failures with EPERM. The PostgreSQL test registered an explicit skip without its opted-in database. The native core harness stopped during initdb with shared-memory EPERM. These results leave SQL execution, real HTTP delivery, broker release, process crash recovery and live scenario 13 unverified in this environment.

The notification-branch host run passed all six PostgreSQL checks covering release gating, idempotency, two claimers, receipt order, fallback, cutoff accounting, rate cap, exact fixture drops, consent withdrawal, unreachable cases and real lease expiry. The live `scenario 13` runner adds owner APIs, actual result visibility and the acceptance crash/restart boundary. That branch host run stopped at the scenario 12 project-name guard. These are historical results.

**Live pass.** Fresh project `ph-serving-release-n13-1830` on `453b594` exited 0 after baseline scenarios 1/2/4/7/10/11, scenario 12 **preparation only**, and scenario 13. Scenario 13 results: 12 candidates and 12 SMS accepts, with one seeded silent drop. There were 2 WhatsApp fallbacks and 13 provider deliveries. Ten candidates were confirmed at the cutoff and 12 at the end, with none unreached. Same-channel duplicates were 0, with 1 cross-channel overlap (`demo-2`, a late SMS receipt after WhatsApp). A real lease reclaim followed the forced delivery-worker kill. The run took 120 business seconds and 17.8 seconds of wall time. [Evidence and log SHA-256](../evidence/notification-host-verified.json)

The live run used 12 synthetic candidates and one forced drop. The separate 200-recipient core test covers the exact 2% drop rate and the rolling 100/s cap. SMS-first needs about 150 minutes for 900,000. Capacity-aware overflow and production-scale delivery remain open. The separate `e50cd50` portless regression supplies the latest scenario 12 outage proof. [Timed serving evidence](0010-publication-extension.md)

[Local run and integration notes](../notifications.md) · [Execution evidence](../evidence/notification-local-verification.json)
