# ParikshaHub solution

Implementation authorized 5 December 2026. Feature-freeze target: 6 December 20:00 IST. Official deadline: 23:59 IST. The employer update waives deployment and a full-scale run; all execution is local and free. No guaranteed delivery date is claimed.

## Requirements and scope

The minimum path is payments → allocation → event-driven cards, then resumable scans → immutable keys → rescoring → normalization. Three independently deployable owners retain separate PostgreSQL roles/databases. Worker kinds scale independently within their owner. React/Vite, Express/TypeScript, Drizzle, Redis, RabbitMQ and a private local S3 interface are retained.

| Requirement | Enforcement |
|---|---|
| One fee per applicant despite ambiguity | Stable `exam-fee:candidate` operation, provider unique ledger, authenticated callback, immutable evidence, conditional paid transition and transactional event |
| Capacity and accessibility | Explicit seat slots; compatible complete matching; unique candidate and occupied slot; atomic activation |
| Recover bulk cards | Versioned immutable input rows, priority job ledger, expiring leases, token-fenced completion, attempt-specific object keys |
| Resume and deduplicate scans | Immutable session manifest, per-image SHA256 verification, logical board sheet identity independent of hub, durable receipts and conflicts |
| Re-score all shifts consistently | Immutable key version, frozen expected identity manifest, unique sheet/workflow score, persisted workflow and normalization |
| Explain each mark | Image digest, sheet ID, key version, scorer version, quarter score and per-question outcomes retained |
| Prevent incomplete results | Exact identity/key-version completion barrier; unresolved/missing/corrupt sheets block normalization |
| Personal data | Synthetic local demo tokens; candidate subject derived locally; private objects; minimal QR response |

## Architecture

```mermaid
flowchart LR
 UI[React / Vite] --> A[Admissions API]
 UI --> C[Credentials API]
 UI --> E[Assessment API]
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
 CD --> CW[Card worker]
 ED --> IW[Ingestion worker]
 ED --> SW[Scoring worker]
 ED --> NW[Normalization worker]
 CW --> S3[Private local S3 filesystem store]
 IW --> S3
 C --> R[Disposable Redis artifact cache]
 A --> G[Gateway simulator / durable callbacks]
```

Only owner-local SQL is used. One shared image has explicit owner/mode configuration. No deployment, remote messaging, billing or account policy changes occur. Independent serving is a separate unmerged extension (ADR 0010); notification delivery remains roadmap work. Neither is implemented in this worktree.

## Decisions

The [ADR index](decisions/README.md) is the canonical decision record. Implemented choices cover owner boundaries, outbox/inbox, job recovery, payment reconciliation, allocation policy/shortfalls/verification, private storage/cache, scan identity and scoring. Approved roadmap records explicitly label all unimplemented work. D-lex remains a deferred alternative, not a v2 guarantee.

Normalization currently uses candidate-weighted population moments, zero-SD-to-overall-mean and binary-double rounding. It ranks by rounded marks, fewer wrong answers, earlier DOB and localeCompare ID tie-break, with a unique position. Exact decimal rounding, anomaly alerts, jointRank and a versioned locale-independent comparator are not implemented; see ADRs 0012–0013. Published corrections, reconstruction and attendance need the additive designs in ADRs 0014–0015/0022.

See the [validation ledger](decisions/validation.md) for exact historical and current results. The [allocation compatibility entry](allocation-decisions.md) links policy and proof details.

## Scenario status

Historical host evidence at 7a614c5 covers 12 synthetic candidates, before allocation changes. Scenario 2 originally reran no job; the allocation branch fixes this with native proof, not yet host integration. Current typecheck and 15 socket-free tests pass; the full CLI/native rerun is blocked by sandbox listen EPERM. See the [evidence ledger](decisions/validation.md). “Implemented” does not mean PASS.

| Scenario | State |
|---|---|
| 1 timeout/duplicate/late payment | Historical host baseline PASS; provider-idempotency condition remains |
| 2 deterministic compatible allocation | Native SQL/HTTP/verification-worker pass and tamper-failure proof; 2,000 v1 equivalence fixtures plus exhaustive oracles; full Docker/broker/900k runner pending |
| 3 centre cancellation | Not implemented |
| 4 card worker killed after upload | Historical host baseline PASS with synchronized SIGKILL/lease recovery |
| 5 photo update urgency | Not implemented; version/priority foundations exist |
| 6 concurrent card release | Basic status/download and byte cache; load unverified |
| 7 interrupted/resumed duplicate batches | Historical host baseline PASS at whole-image receipt boundaries; late-sheet freeze limit remains |
| 8 human review | Quarantine/required-sheet barrier only; review UI/resolution absent |
| 9 objections/refunds | Not implemented |
| 10 revised key, drops, normalization | Historical host baseline PASS with independent arithmetic oracle; same-key correction absent |
| 11 scoring crash | Historical host baseline PASS with compute-before-commit SIGKILL |
| 12 timed independent result serving | Separate unmerged extension; host prepare FAILED HTTP 409 after test pollution; scoring-down/load not run |
| 13 notifications | Not implemented; no vendor/contact sends |
| 14 corrections/department changes | Not implemented |
| 15 offline attendance | Not implemented; demo roster assumes attendance |
| 16 corrupt-sheet isolation | Implemented quarantine/alert/barrier runner; live pending |
| 17 mixed event versions | Unsupported versions parked; side-by-side compatibility not implemented |
| 18 merit rebuild | Immutable inputs retained; rebuild interface not implemented |

## Invariants and boundaries

1. Fee exactly once: conditional on provider idempotency; refunds absent.
2. Capacity: concrete slot uniqueness and full compatible matching.
3. One seat: activated frozen cohort only; no claim for unpaid/unallocated applicants.
4. One accepted sheet and one versioned score: logical identity/hash + immutable score keys.
5. Mark lineage: retained digest/key/scorer/normalization graph; human answer revisions absent.
6. Complete scoring barrier exists here; timed publication is a separate unmerged extension with host scenario 12 failed.
7. Immutable calculations exist; numbered public correction workflow absent.
8. Current online QR pointer exists; cancellation/withdrawal flow absent.
9. Notification invariant not implemented.
10. Synthetic candidate-scoped cards/private files; production identity and all-role privacy review absent. Real local S3 signed roundtrip and unsigned/forged/wrong-secret rejection tests pass.

## AI use and limitations

AI assisted architecture research, code, tests and documentation. Candidate must independently understand and explain every submitted line. Read-only policy reviews informed the ADR roadmap; recommendations are not execution evidence. The notification review attempt yielded no validated findings; its roadmap remains untested. Supervisor integration review remains outstanding. No second writer was launched. No private brief or architecture report is committed. Assertions are separated from actual execution evidence. Missing simulators include SMS, WhatsApp and departments. Real result lookup load numbers, public deployment and walkthrough video are not claimed. Robust minimum completion requires the live tests to pass first.
