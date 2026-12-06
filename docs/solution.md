# ParikshaHub solution

Implementation authorized 5 December 2026. Feature-freeze target: 6 December 14:00 IST. Official deadline: 23:59 IST. The employer update waives deployment and a full-scale run; all execution is local and free. No guaranteed delivery date is claimed.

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

Only owner-local SQL is used. One shared image has explicit owner/mode configuration. No deployment, remote messaging, billing or account policy changes occur. Serving/delivery extraction is deferred until the minimum has genuinely passed live tests.

## Decisions

### Allocation policy `complete-canonical-augment-v2` (stored v1 preserved)

A complete compatible allocation takes precedence over preference satisfaction. Candidates enter in application timestamp then stable ID order. Each candidate's district choices are visited in preference order; within a district, seats with fewer capabilities come first, then stable slot ID. Breadth-first augmenting paths seek a free bucket before moving an earlier placement. If all preferred buckets are full, a path can move earlier candidates to other compatible preferences to fit the complete cohort. Full-bucket occupants are traversed latest-applicant first in v2; stored v1 runs keep their original insertion-order policy. Members of each final capability bucket receive its sorted concrete slots in application order.

This is deterministic maximum-cardinality matching, **not a claim of globally optimal preference counts or lexicographically optimal individual preferences**. Earlier placement can change when necessary for completeness. The fairness compromise is explicit; simple constrained-first greedy was rejected because it can reject a feasible cohort. The implementation uses district/capability buckets to avoid a candidate-by-seat edge matrix. Adversarial augmenting paths can still be expensive; full 900k performance is unverified.

Every slot represents one candidate seat and, when flagged, an already-reserved scribe resource. Capacity is per explicit centre/shift slot, never inferred from the brief's ambiguous shift/day totals. Insufficient compatible capacity stages a blocked plan and district/capability shortage report, completes the job without retries, and writes no active partial allocation. Added capacity permits a new canonical input version. One frozen exam cohort is supported; later eligibility changes and cancellation require a new designed workflow. Paid and explicitly waived candidates qualify. Run input/output hashes are stored; a distinct durable verification job recomputes both input orders and compares stored output with actual assignments. See [allocation ADRs and validation](allocation-decisions.md). Database uniqueness guards capacity even if planning has a defect.

### Durable jobs and events

RabbitMQ durable quorum subscriber queues carry persistent events; publisher confirms precede outbox dispatch marks. Business state and events commit together. A consumer commits inbox deduplication and its local effect/job before acknowledgement. The outbox retains history. Duplicate event IDs and duplicate business-effect keys are separate deduplication boundaries.

Owner-local PostgreSQL job rows are authoritative for recovery, with strict priority among waiting jobs, `SKIP LOCKED`, operational leases, UUID fences, bounded exponential retries and visible dead jobs/alerts. TaskReady events provide durable broker notices; workers poll the ledger as the recovery mechanism. This is intentionally a PostgreSQL work queue, rather than pretending broker notices alone own recovery. Existing running work is not preempted; reserved urgent workers are a later extension.

Work affecting the owner database commits together with job completion after validating the fence. S3 writes happen before database completion; attempt-specific immutable object keys prevent an expired writer from overwriting the selected artifact. Orphan artifacts are acceptable and are not automatically deleted. Leases use database real time, separate from business clock injection.

A single local broker/database/host demonstrates process recovery, not disk or host-loss availability. Consumer outages use bounded quorum redelivery and a dead queue; unsupported payload versions are parked, not silently interpreted.

### Payment ambiguity

A timeout leaves pending. Repeated calls use the same provider key. The simulator has unique key and unique candidate constraints and records the actual accepted charge. Callback event identities are retained. Only the first transition to paid emits PaymentConfirmed. Pending is reconciled through status query; a review case is never automatically cleared. Paid remains monotonic; later conflicting evidence is retained for review rather than silently removing eligibility. Guarantees depend on provider idempotency. Refunds/objections are not implemented.

### Scan acceptance and identity

Logical identity is `exam-2026-{candidateId}-{shift}`. Session identity and content digest are separate. The same logical sheet/hash can be acknowledged in multiple hub sessions; different bytes for that identity create a durable conflict and HTTP 409, never overwrite an accepted sheet. Reusing image bytes under another candidate identity is not merged automatically.

Batches resume at whole-image acknowledgement boundaries. An individual incomplete HTTP PUT is retried from byte zero; multipart/within-image resume is not claimed. Hash and roster association are checked before metadata acceptance. S3 object completion precedes the sheet/receipt/job transaction. A crash before commit leaves an orphan, not an acknowledged lost sheet. Retrying reconciles the deterministic digest key.

The local scanning simulator generates valid PGM image bytes containing a machine-readable answers comment. This is a controlled ingestion/extraction simulator, **not real OMR or OCR**. Corrupt images are quarantined with a durable operator alert; unrelated images continue. No real personal data or third-party AI API is used.

### Scoring and workflow

Raw scores use integer quarter marks: correct +4, wrong -1, blank 0, dropped +4. A key may accept multiple alternative single responses. A dropped response does not count as wrong. Keys and score records reject update/delete. One immutable score exists per workflow/sheet and retains image digest, answer revision 1, scorer version and key version.

An AllocationClosed event carries the activated cohort count and sorted candidate-identity digest. Assessment refuses to freeze until its received roster matches that exact manifest, even if events arrive out of order. Each workflow then freezes board roster identities. Every required sheet must be present and ready; missing/corrupt sheets remain in the denominator. The normalizer compares exact expected sheet IDs and key version, not only counts. Dead score jobs visibly block the workflow. Other jobs continue. A resume endpoint retries failed prerequisites without changing committed scores. Normalization and ready transition commit atomically; process restart discovers pending work.

Population SD is used, with all candidate raw marks weighted equally overall. A zero-SD shift maps to the overall mean. Results round once to two decimals, half away from zero using deterministic JavaScript double arithmetic. This is not arbitrary-precision decimal math; stored parameters and stable traversal support repeatability, with boundary precision a stated limit. Ranking compares published rounded marks, fewer wrong answers, earlier DOB, then stable candidate ID. A revised key recalculates all shifts because overall moments couple them. Old keys, outcomes and normalizations remain available for staff comparison. Candidate-facing revision explanations/publication are deferred.

### Time and privacy

A restricted owner-local business-clock table and admin injection endpoint exist. Real leases/retries do not use that clock. Gateway delayed callbacks use a separate persistent simulator offset. Publication and a synchronized serving clock are not yet implemented; the existence of a clock table is not evidence of scenario 12.

Demo tokens are fixed synthetic identities, not production authentication. Candidate card access derives identity from the token and never accepts another candidate ID. Redis caches immutable PDF bytes only after authorization and an authoritative active-generation lookup; Redis cannot revive a revoked card. Object storage has no host port and verifies SigV4 HMAC and rejects unsigned/forged requests before its S3 router. Local S3rver is an emulator/subset, not a production storage recommendation; unavailable MinIO image pulls prompted this free local substitution.

Drizzle typed schema/query APIs are used for payment reads. Complex transactional locking remains parameterized SQL through pg. SQL-first migrations are checksummed, advisory-locked, atomic per owner and additive to the preserved scaffold; no pre-existing migration was rewritten. This is a deliberate mixed SQL/ORM approach.

## Scenario status

“Implemented; unverified live” is not PASS. See CHECKPOINT.md for the latest actual commands/results.

| Scenario | State |
|---|---|
| 1 timeout/duplicate/late payment | Implemented; unit HTTP test passes; live runner pending |
| 2 deterministic compatible allocation | Native SQL/HTTP/verification-worker pass and tamper-failure proof; 2,000 v1 equivalence fixtures plus exhaustive oracles; full Docker/broker/900k runner pending |
| 3 centre cancellation | Not implemented |
| 4 card worker killed after upload | Implemented synchronized SIGKILL/lease recovery runner; live pending |
| 5 photo update urgency | Not implemented; version/priority foundations exist |
| 6 concurrent card release | Basic status/download and byte cache; load unverified |
| 7 interrupted/resumed duplicate batches | Implemented with hash-conflict checks; live pending |
| 8 human review | Quarantine/required-sheet barrier only; review UI/resolution absent |
| 9 objections/refunds | Not implemented |
| 10 revised key, drops, normalization | Implemented; pure arithmetic tests pass; live independent oracle pending |
| 11 scoring crash | Implemented synchronized compute-before-commit SIGKILL runner; live pending |
| 12 timed independent result serving | Not implemented |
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
6. Complete scoring barrier exists; timed publication absent.
7. Immutable calculations exist; numbered public correction workflow absent.
8. Current online QR pointer exists; cancellation/withdrawal flow absent.
9. Notification invariant not implemented.
10. Synthetic candidate-scoped cards/private files; production identity and all-role privacy review absent. Real local S3 signed roundtrip and unsigned/forged/wrong-secret rejection tests pass.

## AI use and limitations

AI assisted architecture research, code, tests and documentation. Candidate must independently understand and explain every submitted line. The Claude CLI read-only review attempt returned `Execution error` without findings; independent supervisor review remains outstanding. No second writer was launched. No private brief or architecture report is committed. Assertions are separated from actual execution evidence. Missing simulators include SMS, WhatsApp and departments. Real result lookup load numbers, public deployment and walkthrough video are not claimed. Robust minimum completion requires the live tests to pass first.
