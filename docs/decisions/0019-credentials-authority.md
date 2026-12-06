# ADR 0019: Credentials authority, QR process and revocation fence

**Scenario 5 and administrator recovery implemented. Native integration passed; Compose/broker verification pending.** Recorded 6 December 2026.

## Context

An asynchronous QR projection can continue validating a withdrawn card during an outage.

## Decision

Credentials answers online validity from its own database. It serves QR checks independently through `credentials-qr` on port 3005. The candidate API retains `/qr/:id` on port 3002 for existing PDFs and deployments using the owner-local fallback. Both routes query the same head and return only `{valid}` with `Cache-Control: no-store`. New Compose PDFs encode port 3005 by default. Set `PUBLIC_QR_URL` to the public base URL reachable by the scanner. A previously printed URL on port 3002 still needs that API or an edge route to the standalone process.

An authenticated candidate submits a non-interlaced PNG with `POST /photo` and a UUID `Idempotency-Key`. The demo accepts up to 200 KiB and up to 512 pixels on each axis. Credentials normalizes the pixels, stores the PNG privately, and accepts the change at the owner commit. The transaction locks the candidate's head, builds a new generation from the latest requested seat and photo inputs, clears the active pointer, raises `min_valid_version`, records the receipt and writes the urgent job and outbox events. A repeated key with the same photo returns the original receipt, even after a newer photo is accepted. Reusing it with different pixels returns 409. A fresh key for the latest photo binds to the existing generation. The endpoint requires an allocated seat. The initial demo PDFs use a placeholder when no uploaded photo exists.

A worker writes the PDF to a private, lease-specific key and verifies the uploaded photo digest before embedding it. Activation commits the object pointer, active generation, fence and issuance event under the job lease. The generation must still match the requested version and meet `min_valid_version`. An administrator same-input reprint (`POST /admin/cards/:candidateId/reprint`, administrator bearer token and UUID `Idempotency-Key`) keeps any valid predecessor until the activation transaction switches the pointer. It inherits the latest requested photo when a safety reissue is pending. Photo requests always use immediate invalidation.

Administrator recovery uses the existing reissue owner transaction without resetting dead jobs or their retry history. A fresh key creates a new priority-0 generation from the latest stored photo and seat snapshot, even when initial generation or an immediately invalidating photo reissue exhausted all retries. No different photograph is required. Concurrent requests with the same candidate/key return one receipt and enqueue one job. Replays keep the original receipt after newer requests or withdrawal; they do not enqueue work or restore validity. Reusing a photo-request key for a reprint returns 409. A fresh reprint after withdrawal also returns 409. Lease and requested-version fences prevent any exhausted or superseded worker from activating an old QR. This is an explicit staff recovery operation, with no automatic retry policy change.

`/card` resolves the candidate from their token and checks the current, ready generation before reading PDF bytes from Redis or S3. It checks the pointer again after loading bytes so a download paused during revocation cannot send the old PDF. A request racing a switch can return 409 and consumers can retry. Checks beginning after the acceptance commit see the new authority state. Online revocation cannot recall a PDF already downloaded.

## Alternatives

A serving QR projection would need acknowledgement hops. The version fence also covers withdrawal while the requested generation is still unchanged. Separate owner counters allow photo updates and seat reassignments to arrive independently.

## Consequences

Photo changes may temporarily leave no valid card. PostgreSQL orders claimable work by priority and `card-worker-urgent` reserves capacity for priority 0. General card workers can also pick urgent work. Running jobs keep their leases. Unreferenced photo or PDF objects from concurrent uploads and failed attempts remain private and may accumulate during replay or recovery.

## Scenario 3 integration contract

The Credentials transaction assigns every card generation. A future Admissions `SeatReassigned` v1 event carries `candidateId`, `seatRevision`, the same-shift seat, `cancellationSeq` and `reason`. Its Credentials handler should compare `seatRevision` with the latest requested seat revision under the head lock, ignore duplicates or older revisions, retain the current photo snapshot and queue a new generation with immediate invalidation. The inbox receipt and owner transition belong in the same transaction. A withdrawal without a replacement can clear `active_id` and raise the fence to `version+1`. A photo or reprint cannot copy those withdrawn seat inputs. Admissions reports invalidation pending until Credentials commits and acknowledges it. The seat handler, cancellation repair and notifications remain future phase 1 work under ADR 0020.

## Scenario and invariant

Scenario 5 and the online card portion of invariant 8. Scenario 3 can use the same fence and activation path. Any photo cutoff requires a separate policy decision.

## Validation evidence

In a fresh running Compose project, `docker compose run --rm tools npm run scenario -- 5` establishes the original cards, then checks immediate QR revocation through both APIs, a stable request receipt, a new authenticated PDF, priority 0 and 11 unchanged cards. The native command `node --import tsx scripts/native-verify.ts` uses a fresh PostgreSQL cluster and private local S3. Its Credentials test adds acceptance rollback, a paused cache hit, the reserved worker with a queued bulk backlog, upload before SIGKILL, lease recovery, stale generation completion and the reprint transition. It also exhausts actual job attempts for both initial generation and photo reissue, recovers through the administrator HTTP endpoint, and checks missing/invalid/candidate-token rejection, invalid keys, concurrent duplicate recovery, retained photo/seat counters, withdrawal rejection and old QR invalidity on both APIs. The cache test uses a Redis double to pause a hit deterministically. See the evidence ledger for executed results.

## Sequential integration

Apply Credentials migration `0004_card_reissue.sql` before running the upgraded Credentials API and workers. Restart all card workers on the new implementation so each one enforces the generation fence. The Compose entrypoints apply the migration under the existing owner advisory lock. Shared changes are the QR and urgent worker wiring in `src/main.ts` and `compose.yaml`, a priority ceiling in `src/jobs.ts`, a generic read alias in `src/storage.ts`, and the QR port reset that keeps `scripts/verify-serving.sh` portless. The broker uses its existing v1 allocation event and `TaskReady` wake-up. Reissue and revocation events use the existing outbox with no new subscriber bindings.

[Decision index](README.md) · [Evidence ledger](validation.md)
