# ADR 0001: Owner services and deployment boundaries

Status: **Implemented**. Recorded 6 December 2026.

## Context

Payments, card generation and scoring have different failure and scaling boundaries.

## Decision

Admissions owns applicants, fee state, slots and allocation. Credentials owns card generations and active pointers. Assessment owns sheets, keys, scores, normalization and publication requests. Serving owns projected results and the candidate release clock. Each owner has a separate PostgreSQL role and database. APIs, relays, consumers and each worker kind run as separate processes from one image. Owner-local SQL includes parameterized pg transactions and Drizzle payment reads; migrations are checksummed and atomic per owner.

## Alternatives

A shared database would permit cross-owner coupling. A service per worker would fragment transactions without adding a data boundary.

## Consequences

Broker-delivered facts replace cross-database reads. One local database server and host remain a shared failure domain. Serving answers eligible reads from its own database during an Assessment outage. Host runs on `2163c7c` and `e50cd50` verified this with seven Assessment processes stopped. [Timed result serving](0010-publication-extension.md)

## Scenario and invariant

Minimum event-driven pipeline; owner isolation supports invariant 10, but fixed demo tokens are not production identity.

## Validation evidence

`src/db.ts`, `src/main.ts`, `src/schema.ts`, `src/migrate.ts`, `infra/init.sql`, `compose.yaml`; historical host baseline and native owner-connect negative test in the ledger. Separate owner databases for Serving and Delivery ran in the host proofs for scenario 12 ([evidence](../evidence/serving-host-verified.json)) and scenario 13 ([evidence](../evidence/notification-host-verified.json)).

[Decision index](README.md) · [Evidence ledger](validation.md)
