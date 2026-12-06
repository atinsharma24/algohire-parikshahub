# ADR 0001: Owner services and deployment boundaries

Status: **Implemented**. Recorded 6 December 2026.

## Context

Payments, card generation and scoring have different failure and scaling boundaries.

## Decision

Admissions owns applicants, fee state, slots and allocation; credentials owns card generations and active pointers; assessment owns sheets, keys, scores and normalization. Each has a separate PostgreSQL role/database. APIs, relays, consumers and each worker kind run as separate processes from one image. Owner-local SQL includes parameterized pg transactions and Drizzle payment reads; migrations are checksummed and atomic per owner.

## Alternatives

A shared database would permit cross-owner coupling. A service per worker would fragment transactions without adding a data boundary.

## Consequences

Broker-delivered facts replace cross-database reads. One local database server/host remains a shared failure domain. The separate serving extension is described in ADR 0010 and is unmerged here.

## Scenario and invariant

Minimum event-driven pipeline; owner isolation supports invariant 10, but fixed demo tokens are not production identity.

## Validation evidence

`src/db.ts`, `src/main.ts`, `src/schema.ts`, `src/migrate.ts`, `infra/init.sql`, `compose.yaml`; historical host baseline and native owner-connect negative test in the ledger.

[Decision index](README.md) · [Evidence ledger](validation.md)
