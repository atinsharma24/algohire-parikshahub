# ADR 0019: Credentials authority, QR process and revocation fence

**Scenario 5 and administrator recovery implemented.** Scenario 5 host PASS on `04243b7`. Administrator recovery native PASS. Updated 6 December 2026.

## Context

An asynchronous QR projection can continue validating a withdrawn card during an outage.

## Decision

Credentials answers online validity from its own database. It serves QR checks independently through `credentials-qr` on port 3005. The candidate API retains `/qr/:id` on port 3002 for existing PDFs and deployments using the owner-local fallback. Both routes query the same head and return only `{valid}` with `Cache-Control: no-store`. New Compose PDFs encode port 3005 by default. Set `PUBLIC_QR_URL` to the public base URL reachable by the scanner. A previously printed URL on port 3002 still needs that API or an edge route to the standalone process.

An authenticated candidate submits a non-interlaced PNG with `POST /photo` and a UUID `Idempotency-Key`. The demo accepts up to 200 KiB and up to 512 pixels on each axis. Credentials normalizes the pixels and checks the digest against the latest requested generation under the candidate head lock. A changed digest writes the PNG to a unique private key before queuing the new generation. The owner commit accepts the change, clears the active pointer, raises `min_valid_version`, and records the version, receipt, urgent job and outbox events together. A repeated key with the same photo returns the original receipt, even after a newer photo is accepted. Reusing it with different pixels returns 409. A fresh key for the latest photo binds to the existing generation without writing another object or enqueueing a job. Fresh requests require a current seat assignment. The initial demo PDFs use a placeholder when no uploaded photo exists.

A worker writes the PDF to a private, lease-specific key and verifies the uploaded photo digest before embedding it. Activation commits the object pointer, active generation, fence and issuance event under the job lease. The generation must still match the requested version and meet `min_valid_version`. An administrator same-input reprint (`POST /admin/cards/:candidateId/reprint`, administrator bearer token and UUID `Idempotency-Key`) keeps any valid predecessor until the activation transaction switches the pointer. It inherits the latest requested photo when a safety reissue is pending. Photo requests always use immediate invalidation.

Administrator recovery uses the existing reissue owner transaction without resetting dead jobs or their retry history. A fresh key creates a new priority-0 generation from the latest stored photo and seat snapshot, even when initial generation or an immediately invalidating photo reissue exhausted all retries. No different photograph is required. Concurrent requests with the same candidate/key return one receipt and enqueue one job. Replays keep the original receipt after newer requests or withdrawal; they do not enqueue work or restore validity. Reusing a photo-request key for a reprint returns 409. A fresh reprint after withdrawal also returns 409. Lease and requested-version fences prevent any exhausted or superseded worker from activating an old QR. This is an explicit staff recovery operation, with no automatic retry policy change.

`/card` resolves the candidate from their token and checks the current, ready generation before reading PDF bytes from Redis or S3. It checks the pointer again after loading bytes so a download paused during revocation cannot send the old PDF. A request racing a switch can return 409 and consumers can retry. Checks beginning after the acceptance commit see the new authority state. Online revocation cannot recall a PDF already downloaded.

## Alternatives

A serving QR projection would need acknowledgement hops. The version fence also covers withdrawal while the requested generation is still unchanged. Separate owner counters allow photo updates and seat reassignments to arrive independently.

## Consequences

Photo changes may temporarily leave no valid card. PostgreSQL orders claimable work by priority and `card-worker-urgent` reserves capacity for priority 0. General card workers can also pick urgent work. Running jobs keep their leases.

A changed photo holds the head lock and a database connection during private object storage I/O. Bucket creation and upload share a five-second deadline, so a storage outage can delay other transitions for the same candidate until the write fails and the transaction rolls back. A storage deadline returns 503 and the candidate can retry with the same idempotency key. A crash or failed commit after the upload can still leave a private, unreferenced photo because S3 and PostgreSQL commit independently. A timed-out upload can also leave an object if S3 accepted it before the client received a response. The photo client sends one PUT per key. A retry that still needs to upload uses a fresh key, so it cannot overwrite an object from an earlier attempt. Failed PDF attempts can likewise leave private, unreferenced objects.

## Scenario 3 integration contract

The Credentials transaction assigns every card generation. A future Admissions `SeatReassigned` v1 event carries `candidateId`, `seatRevision`, the same-shift seat, `cancellationSeq` and `reason`. Its Credentials handler should compare `seatRevision` with the latest requested seat revision under the head lock, ignore duplicates or older revisions, retain the current photo snapshot and queue a new generation with immediate invalidation. The inbox receipt and owner transition belong in the same transaction. A withdrawal without a replacement can clear `active_id` and raise the fence to `version+1`. A photo or reprint cannot copy those withdrawn seat inputs. Admissions reports invalidation pending until Credentials commits and acknowledges it. The seat handler, cancellation repair and notifications remain future phase 1 work under ADR 0020.

## Scenario and invariant

Scenario 5 and the online card portion of invariant 8. Scenario 3 can use the same fence and activation path. Any photo cutoff requires a separate policy decision.

## Validation evidence

In a fresh running Compose project, `docker compose run --rm tools npm run scenario -- 5` establishes the original cards, then checks immediate QR revocation through both APIs, a stable request receipt, a new authenticated PDF, priority 0 and 11 unchanged cards. The native command `node --import tsx scripts/native-verify.ts` uses a fresh PostgreSQL cluster and private local S3. Its Credentials test adds acceptance rollback, a paused cache hit, the reserved worker with a queued bulk backlog, upload before SIGKILL, lease recovery, stale generation completion and the reprint transition. It also exhausts actual job attempts for both initial generation and photo reissue, recovers through the administrator HTTP endpoint, and checks missing/invalid/candidate-token rejection, invalid keys, concurrent duplicate recovery, retained photo/seat counters, withdrawal rejection and old QR invalidity on both APIs. The cache test uses a Redis double to pause a hit deterministically. See the evidence ledger for executed results.

On `04243b7`, a fresh-project scenario 5 produced a new version 2 card at priority 0 and left 11 cards unchanged, with reissue in 392 ms. Administrator recovery passed the native suite with 19 integration tests. The `e50cd50` portless regression passed with the isolated Credentials test skipped. The separate card benchmark covered authenticated status and digest-verified downloads. Compose administrator recovery and the stale-cache race against real Redis remain unverified. [Scenario 5 evidence](../evidence/strong-scenario-gates.json) · [Native recovery evidence](../evidence/card-recovery.json) · [Card benchmark evidence](../evidence/card-load-host-verified.json)

The photo storage regression cases in the Credentials test require the same isolated PostgreSQL and S3 setup. They check stored keys and bytes, concurrent replays, a fresh key for an unchanged digest, competing photo changes, a request waiting behind withdrawal, and rollback at commit after an upload.

## Sequential integration

Apply Credentials migration `0004_card_reissue.sql` before running the upgraded Credentials API and workers. Restart all card workers on the new implementation so each one enforces the generation fence. The Compose entrypoints apply the migration under the existing owner advisory lock. Shared changes are the QR and urgent worker wiring in `src/main.ts` and `compose.yaml`, a priority ceiling in `src/jobs.ts`, a generic read alias in `src/storage.ts`, and the QR port reset that keeps `scripts/verify-serving.sh` portless. The broker uses its existing v1 allocation event and `TaskReady` wake-up. Reissue and revocation events use the existing outbox with no new subscriber bindings.

[Decision index](README.md) · [Evidence ledger](validation.md)
