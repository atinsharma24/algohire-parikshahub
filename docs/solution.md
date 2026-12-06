# ParikshaHub solution

Implementation authorized 5 December 2026. Feature-freeze target: 6 December 20:00 IST. Official deadline: 23:59 IST. The employer update waives deployment and a full-scale run; all execution is local and free. No guaranteed delivery date is claimed.

## Requirements and scope

The minimum path is payments → allocation → event-driven cards, then resumable scans → immutable keys → rescoring → normalization. Admissions, Credentials, Assessment, Serving and Delivery each have a PostgreSQL role and database. Worker kinds scale independently within their owner. React/Vite, Express/TypeScript, Drizzle, Redis, RabbitMQ and a private local S3 interface are retained.

| Requirement | Enforcement |
|---|---|
| One fee per applicant despite ambiguity | Stable `exam-fee:candidate` operation, provider unique ledger, authenticated callback, immutable evidence, conditional paid transition and transactional event |
| Capacity and accessibility | Explicit seat slots; compatible complete matching; unique candidate and occupied slot; atomic activation |
| Recover bulk cards | Versioned immutable input rows, priority job ledger, expiring leases, token-fenced completion, attempt-specific object keys; administrator reprint recovers exhausted jobs with the latest stored photo and seat |
| Resume and deduplicate scans | Immutable session manifest, per-image SHA256 verification, logical board sheet identity independent of hub, durable receipts and conflicts |
| Re-score all shifts consistently | Immutable key version, frozen expected identity manifest, unique sheet/workflow score, persisted workflow and normalization |
| Explain each mark | Image digest, sheet ID, key version, scorer version, quarter score and per-question outcomes retained |
| Prevent incomplete or early results | Exact scoring identity/key-version barrier, latest-key scheduling check, atomic serving projection and statement-time release gate |
| Personal data | Synthetic local demo tokens; candidate subject derived locally; private objects; minimal QR response |

## Architecture

```mermaid
flowchart LR
 UI[React / Vite] --> A[Admissions API]
 UI --> C[Credentials API]
 UI --> E[Assessment API]
 Client[Candidate API client] --> S[Serving API]
 S --> SD[(Serving DB)]
 A --> AD[(Admissions DB)]
 C --> CD[(Credentials DB)]
 E --> ED[(Assessment DB)]
 AD --> AR[Outbox relay]
 CD --> CR[Outbox relay]
 ED --> ER[Outbox relay]
 AR --> B[RabbitMQ durable topic exchange]
 CR --> B
 ER --> B
 B --> CI[Credentials inbox / card job]
 B --> EI[Assessment inbox / roster]
 CI --> CD
 EI --> ED
 AD --> AW[Allocation worker]
 AD --> AV[Allocation verification worker]
 CD --> CW[Card worker]
 ED --> IW[Ingestion worker]
 ED --> SW[Scoring worker]
 ED --> NW[Normalization worker]
 ED --> PW[Publication worker]
 PW --> S3
 B --> SI[Serving inbox]
 SI --> SD
 SD --> PJ[Projection worker]
 PJ --> S3
 SD --> NS[Notice release worker / serving outbox]
 NS --> B
 B --> D[Delivery inbox and worker]
 D --> DD[(Delivery DB)]
 D --> N[SMS / WhatsApp simulator]
 N -->|Receipts| D
 CW --> S3[Private local S3 filesystem store]
 IW --> S3
 C --> R[Disposable Redis artifact cache]
 A --> G[Gateway simulator / durable callbacks]
```

Each process uses owner-local SQL. One shared image has explicit owner and worker modes. Assessment builds a private, content-addressed snapshot and publishes its digest through the outbox. Serving validates and imports the full snapshot before the release minute. Candidate reads use only the serving database and its clock. After release, the Serving outbox feeds Delivery, which owns SMS attempts, receipts and WhatsApp fallback. [Timed serving decision](decisions/0010-publication-extension.md) · [Notification design](notifications.md)

## Decisions

The [ADR index](decisions/README.md) is the canonical decision record. Implemented choices cover owner boundaries, outbox/inbox, job recovery, payment reconciliation, allocation policy/shortfalls/verification, private storage/cache, scan identity and scoring. Approved roadmap records explicitly label all unimplemented work. D-lex remains a deferred alternative, not a v2 guarantee.

Normalization currently uses candidate-weighted population moments, zero-SD-to-overall-mean and binary-double rounding. It ranks by rounded marks, fewer wrong answers, earlier DOB and localeCompare ID tie-break, with a unique position. Exact decimal rounding, anomaly alerts, jointRank and a versioned locale-independent comparator are not implemented; see ADRs 0012–0013. Published corrections, reconstruction and attendance need the additive designs in ADRs 0014–0015/0022.

See the [validation ledger](decisions/validation.md) for exact historical and current results. The [allocation compatibility entry](allocation-decisions.md) links policy and proof details.

## Scenario status

Historical host evidence covers 12 synthetic candidates. Later runs verified allocation v2, photo reissue, timed serving during an assessment outage and corrupt-sheet isolation. The release candidate still needs combined host verification. [Evidence ledger](decisions/validation.md)

| Scenario | State |
|---|---|
| 1 timeout/duplicate/late payment | Historical host baseline PASS; provider-idempotency condition remains |
| 2 deterministic compatible allocation | Native SQL/HTTP/verification-worker pass and tamper-failure proof; 2,000 v1 equivalence fixtures plus exhaustive oracles; full Docker/broker/900k runner pending |
| 3 centre cancellation | Not implemented |
| 4 card worker killed after upload | Historical host baseline PASS with synchronized SIGKILL/lease recovery |
| 5 photo update urgency | Earlier host run passed urgent reissue and immediate QR revocation. Administrator recovery passed the isolated native suite |
| 6 concurrent card release | Basic status/download and byte cache; load unverified |
| 7 interrupted/resumed duplicate batches | Historical host baseline PASS at whole-image receipt boundaries; late-sheet freeze limit remains |
| 8 human review | Quarantine/required-sheet barrier only; review UI/resolution absent |
| 9 objections/refunds | Not implemented |
| 10 revised key, drops, normalization | Historical host baseline PASS with independent arithmetic oracle; same-key correction absent |
| 11 scoring crash | Historical host baseline PASS with compute-before-commit SIGKILL |
| 12 timed independent result serving | Earlier fresh-project host run passed timed release, assessment shutdown and zero-error load. Integrated revision rerun pending |
| 13 notifications | Six PostgreSQL core checks passed on the notification branch. Integrated end-to-end scenario pending |
| 14 corrections/department changes | Not implemented |
| 15 offline attendance | Not implemented; demo roster assumes attendance |
| 16 corrupt-sheet isolation | Earlier host run passed quarantine, alerts, scoring the other 11 sheets and the publication barrier |
| 17 mixed event versions | Unsupported versions parked; side-by-side compatibility not implemented |
| 18 merit rebuild | Immutable inputs retained; rebuild interface not implemented |

## Invariants and boundaries

1. Fee exactly once: conditional on provider idempotency; refunds absent.
2. Capacity: concrete slot uniqueness and full compatible matching.
3. One seat: activated frozen cohort only; no claim for unpaid/unallocated applicants.
4. One accepted sheet and one versioned score: logical identity/hash + immutable score keys.
5. Mark lineage: retained digest/key/scorer/normalization graph; human answer revisions absent.
6. Complete scoring gates scheduling, and all rows stage in one serving transaction. The serving clock determines eligibility in one query. Earlier fresh-project proof covers 12 candidates.
7. Scheduled and projected revisions are immutable. The serving path accepts consecutive revisions of the same cohort with a newer key and later minute. Same-key normalization corrections and department updates remain roadmap work.
8. Credentials serves the current online QR pointer and immediately revokes obsolete cards at photo acceptance. Cancellation remains pending implementation.
9. The delivery ledger enforces one operation per candidate, revision and channel. Positive receipts establish reach, and reports retain unreached candidates. Production-scale reach remains unmeasured.
10. Synthetic candidate tokens scope card and result reads. Private S3 signed-roundtrip and unsigned, forged and wrong-secret rejection tests have historical passing evidence. Production identity and all-role privacy remain beyond the current implementation.

## AI use and limitations

AI assisted architecture research, code, tests and documentation. Candidate must independently understand and explain every submitted line. Read-only policy reviews informed the ADR roadmap. The current validation ledger records runtime evidence and open gates. Department signature verification and production notification channels remain future work. The walkthrough video remains pending, and the employer waived public deployment.
