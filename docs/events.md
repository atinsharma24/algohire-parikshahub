# Events, queues and worker ledger

Envelope: `{id:uuid,type:string,version:1,producer,occurredAt,traceId,data}`. Unknown additive fields are tolerated. Unsupported versions/types are parked in the subscriber dead queue. Full mixed-version compatibility is not claimed.

Exchange `domain` is durable/topic. Routing is `{owner}.{type}`. Durable quorum queues: `admissions.events`, `credentials.events`, `assessment.events`, `serving.events`; corresponding `.dead` queues retain poison/unsupported events. Prefetch 8, delivery limit 10. Single broker with a volume is process durability, not machine HA. Dead-letter forwarding is not configured for replicated at-least-once safety.

| Event | Producer | Consumer/effect | Data |
|---|---|---|---|
| PaymentConfirmed | admissions | retained history; no current subscriber | candidateId,key |
| SeatAllocated | admissions | credentials: version-1 card + job; assessment: expected roster | candidateId,seat{id,centre,shift,district,ground,scribe},allocationId,dob,photoVersion |
| AllocationClosed | admissions | assessment: authoritative complete identity manifest | allocationId,expectedCount,identityDigest of sorted candidate IDs |
| TaskReady | each owner | own subscriber inbox; workers poll durable ledger for recovery | kind,jobId |
| AdmitCardReissueRequested | credentials | retained acceptance history | candidateId,cardId,version,cause,invalidation |
| AdmitCardRevoked | credentials | retained immediate revocation history | candidateId,cardId,minValidVersion,cause |
| AdmitCardIssued | credentials | retained history; card reads remain credentials-owned | candidateId,cardId,version |
| SheetCaptured | assessment | retained history; local ingestion job committed alongside | sheetId,digest |
| SheetReady | assessment | retained history | sheetId |
| SheetQuarantined | assessment | durable operator alert plus history | sheetId,reason |
| ScoringStarted | assessment | retained history; local score/normalise jobs | workflowId,keyVersion,expected |
| ResultRevisionReady | assessment | retained calculation-ready history, no visibility effect | workflowId,keyVersion,digest |
| ResultPublicationPrepared | assessment | serving inbox + durable projection job; verify private snapshot then atomic import | revision,previousRevision,workflowId,keyVersion,normalisationDigest,publishAt,reason,count,identityDigest,objectKey,sha256 |
| ResultProjectionPrepared | serving | retained acknowledgement that staging completed | revision,sha256,count,publishAt |
| JobDead | any owner | durable owner alert plus retained history | jobId,kind,reason when available |

Business state and outgoing rows commit in one owner transaction. Relays lock up to 100 unsent outbox rows with SKIP LOCKED, publish persistent messages, wait for confirms, then mark sent. A crash after confirms republishes; inbox event IDs plus business unique keys tolerate this. Unsubscribed facts remain retained in the outbox for future projection/replay; they do not imply delivery to an absent service.

Consumers validate before applying. Inbox and effect/job commit before ack. Database failure sleeps before nack/requeue; after the quorum delivery limit an operator must investigate/replay the dead message. Unknown schemas are never silently mapped. An outbox relay is separately deployed per owner and cannot query other databases.

## Owner-local worker queues

Shared `jobs` table fields: id,kind,effect_key,payload,priority,state,attempts,max_attempts,available_at,lease_token,lease_until,last_error,trace_id,created_at. Unique `(kind,effect_key)` is business idempotency. Priority 0 is urgent, 10 bulk. Waiting work is ordered by priority then availability/creation/id. Running jobs are not preempted. Leases default 15 real seconds. Fences include token, state and unexpired lease. Bounded retries use 2^attempt seconds capped at 30; dead jobs retain error and create a durable alert/event. Repeatedly killed jobs are reaped to dead at the retry limit.

| Kind | Owner | Effect identity | Recovery |
|---|---|---|---|
| allocate | admissions | allocate:request-uuid | canonical input deduplication; blocked plan or atomic full activation/outbox |
| allocate-verify | admissions | verify:request-uuid | stored-policy recomputation; durable evidence and terminal done/dead |
| card | credentials | candidate:version | immutable attempt-specific S3 object; fenced active pointer |
| ingest | assessment | logical sheet | verify stored digest; ready answers or quarantine/alert |
| score | assessment | workflow:sheet | immutable unique score and job completion transaction |
| normalise | assessment | workflow | exact manifest barrier; waiting does not consume attempt budget |
| publication | assessment | revision | deterministic private snapshot then fenced completion/outbox transaction |
| project | serving | revision:sha256 | verified complete import plus activation schedule/outbox/completion transaction |

Fault API arms one durable cut. `afterUpload` kills a card worker between S3 and completion. `afterCompute` kills scoring before its transaction. `afterCommit` can kill scoring after durable completion. Switch consumption and hit/job ID are recorded before SIGKILL. Operational leases/retries use database time; gateway late callbacks use a separate injected simulator offset.

No department endpoint or signature verification is implemented. No external notification delivery is claimed.

## Result publication contract

`ResultPublicationPrepared` is version 1, producer `assessment`, routing key `assessment.ResultPublicationPrepared`. Only the serving subscriber accepts it; its inbox and projection job commit before acknowledgement. Numbers are positive integers; count is bounded to 10,000; SHA-256 fields are lowercase 64-character hex. Revision 1 has null predecessor; later revisions require predecessor `revision-1`. PublishAt is UTC ISO time; the admin scheduling API requires a whole minute. Reason is nonempty, at most 1,000 characters. Object key is `results/{sha256}.json`. Unknown additive event fields are tolerated; unknown event versions are parked.

Snapshot format 1 repeats that exact metadata and contains the complete minimal per-candidate lineage rows. Original bytes and expected SHA-256 are compared, then exact count/identity digest, unique ranks/candidate IDs and one key version are checked. Source ready is not public activation. Serving's own database schedule and clock are authoritative. See [publication design](publication.md) for gates, duplicate/gap handling and missed-minute limits. A `ResultProjectionPrepared` acknowledgement means complete schedule staged; it does not claim the release minute has arrived or a notification was sent.

## Result notice contract

`ResultNoticeDue` is version 1 with producer `serving` and routing key `serving.ResultNoticeDue`. At or after the committed release time, Serving commits each page and its cursor together. The page carries the revision, publish and release timestamps, exact cohort count and digest, and up to 100 synthetic candidate references. Delivery commits its inbox entry, immutable release metadata and deduplicated candidate intents before acknowledging on `delivery.events`. Positive authenticated simulator receipts are recorded independently of broker acknowledgements. [Notification design](notifications.md)
