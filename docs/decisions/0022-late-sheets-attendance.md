# ADR 0022 — Whole-image fallback, late sheets and attendance finality

**Status** · Whole-image retry and late-sheet recovery implemented. Scenario 7 interruption host PASS; scenario 16 host PASS. Attendance finality remains a design (scenario 15 not implemented). Updated 6 December 2026.

## Decision

Keep the bounded 2 MiB whole-image PUT. A hub resumes from the missing entries in its immutable session manifest. Acceptance verifies the SHA-256 of the entire body. The first accepted digest owns the logical identity, and identical retries create at most one receipt per session. Conflicts are recorded once per logical sheet ID and submitted digest. For complete PUTs, the conflict log includes malformed board IDs, candidates outside the roster, wrong shifts, and identities outside the frozen workflow.

A workflow freezes its expected sheet IDs, candidate IDs and shifts. A first capture after freeze must match the assessment roster and an existing workflow’s expected identity. Other expected sheets keep scoring while any one sheet is missing or still ingesting. The score job defers for five seconds in the durable ledger and refunds that claim’s attempt under its current lease. Genuine failures consume retries. Malformed scan contents go to quarantine with a correlated alert. Quarantined sheets and exhausted ingestion jobs can block the workflow after scoring retries, while other sheets continue. Normalisation requires every expected identity to have a score for that workflow’s key.

The admin `GET /workflows/:id` response lists unresolved inputs in `missing`. Each entry carries `sheetId`, `candidateId`, `shift` and a state of `missing`, `accepted`, `quarantined` or `ingest_failed`. A workflow whose score job already exhausted its retries before this change can use the existing `POST /workflows/:id/resume` operation.

## Consequences

Whole-image retry can be costly on an unstable link. The packet’s examples use an assumed 200 KB image at 370 kbit/s and a mean 60 seconds between drops. A 2 MiB image on the same link takes roughly 45 seconds per uninterrupted transfer. Revisit byte-offset upload if measured per-image transfer time approaches half the mean time between drops. The current protocol can leave a content-addressed object after a roster rejection because storage precedes database acceptance. Missing jobs poll on the assessment ledger. Queue load at exam scale remains unmeasured.

Attendance finality would require a contiguous sequence from each centre and shift through a final marker, explicit status for every candidate, and a durable flag when an absent candidate has a sheet. The demo workflow still uses the allocated roster as its expected cohort. Scenario 15 is unimplemented.

## Evidence

The scenario 7 runner now sends half an image against the full declared length, interrupts the connection, and checks the missing receipt before verifying the 422 for a complete short body and retrying the whole image. The native tests add server-observed partial bytes and duplicate-hub coverage, a nine-sheet late-upload scoring test with repeated fenced claims, an isolated eleven-good/one-corrupt test, and four 40-action seeded sequences for invariant 4. Those tests are typechecked. In the recorded packet run, the local sandbox denied loopback listener creation before the native verifier started PostgreSQL or object storage.

Minimum scenario 7 passed on `04243b7`, `453b594` and `e50cd50`. The final runner sent 30 of 60 bytes, verified a 422 short body, resumed six sheets and checked two duplicate batches and one conflict. Strong scenario 16 passed on `04243b7` with one sheet quarantined, 11 scored, the workflow blocked and two alerts. The `e50cd50` host integration suite also passed the frozen board9 late-upload and scenario 16 malformed-sheet fixtures. [Separate scenario gates](../evidence/strong-scenario-gates.json) · [Final host evidence](../evidence/final-host-verified.json)

[Packet E verification record](../evidence/late-sheet-recovery.json) · [Decision index](README.md) · [Evidence ledger](validation.md)
