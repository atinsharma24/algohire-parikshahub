# ADR 0008: Private S3 objects and disposable Redis cache

Status: **Implemented local boundary**. Recorded 6 December 2026.

## Context

Large artifacts belong outside relational rows, while cached bytes must not decide authorization or validity.

## Decision

Store sheet images and card PDFs in private local S3-compatible storage. Commit metadata after object completion. Candidate access derives identity from the token and checks the authoritative active card before Redis lookup. QR returns minimal validity only. Use synthetic demo identities. Local S3rver replaces an unavailable MinIO image; the retained service name does not imply MinIO behavior.

## Alternatives

Public buckets leak artifacts; Redis as authority can revive revoked data. Keeping files in PostgreSQL couples bulk bytes to transactional work.

## Consequences

Orphans are acceptable; no automatic deletion policy. Local emulator and fixed tokens are not production IAM/storage. Current PDFs show a photo-version label, not an embedded photo. Future immediate revocation is ADR 0019.

## Scenario and invariant

Invariant 10, card access in scenario 6. The `e50cd50` card benchmark passed authenticated status and PDF download stages, including PDF digest checks. Production all-role privacy review remains pending. [Card benchmark evidence](../evidence/card-load-host-verified.json)

## Validation evidence

`src/storage.ts`, `src/cache.ts`, `src/cards.ts`, `scripts/object-store.cjs`, `tests/storage.test.ts`; prior signed roundtrip and unsigned/forged/wrong-secret negative tests. Later host suites exercised private S3 through card, scan and publication scenarios.

[Decision index](README.md) · [Evidence ledger](validation.md)
