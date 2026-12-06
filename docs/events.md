# Events, queues and worker ledger

Envelope: `{id:uuid,type:string,version:1,producer,occurredAt,traceId,data}`. Unknown additive fields are tolerated. Unsupported versions/types are parked in the subscriber dead queue. Full mixed-version compatibility is not claimed.

Exchange `domain` is durable/topic. Routing is `{owner}.{type}`. Durable quorum queues: `admissions.events`, `credentials.events`, `assessment.events`; corresponding `.dead` queues retain poison/unsupported events. Prefetch 8, delivery limit 10. Single broker with a volume is process durability, not machine HA. Dead-letter forwarding is not configured for replicated at-least-once safety.

| Event | Producer | Consumer/effect | Data |
|---|---|---|---|
| PaymentConfirmed | admissions | retained history; no current subscriber | candidateId,key |
| SeatAllocated | admissions | credentials: version-1 card + job; assessment: expected roster | candidateId,seat{id,centre,shift,district,ground,scribe},allocationId,dob,photoVersion |
| AllocationClosed | admissions | assessment: authoritative complete identity manifest | allocationId,expectedCount,identityDigest of sorted candidate IDs |
| TaskReady | each owner | own subscriber inbox; workers poll durable ledger for recovery | kind,jobId |
| AdmitCardIssued | credentials | retained history; serving deferred | candidateId,cardId,version |
| SheetCaptured | assessment | retained history; local ingestion job committed alongside | sheetId,digest |
| SheetReady | assessment | retained history | sheetId |
| SheetQuarantined | assessment | durable operator alert plus history | sheetId,reason |
| ScoringStarted | assessment | retained history; local score/normalise jobs | workflowId,keyVersion,expected |
| ResultRevisionReady | assessment | retained history; serving deferred | workflowId,keyVersion,digest |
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

Fault API arms one durable cut. `afterUpload` kills a card worker between S3 and completion. `afterCompute` kills scoring before its transaction. `afterCommit` can kill scoring after durable completion. Switch consumption and hit/job ID are recorded before SIGKILL. Operational leases/retries use database time; gateway late callbacks use a separate injected simulator offset.

No department endpoint or signature verification is implemented. No external notification delivery is claimed.
