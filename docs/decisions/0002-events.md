# ADR 0002: RabbitMQ and transactional outbox/inbox

Status: **Implemented**. Recorded 6 December 2026.

## Context

Database commits and broker delivery cannot form one local atomic operation.

## Decision

Commit business state and outbox together; relay persistent messages to a durable topic exchange and quorum subscriber queues, wait for publisher confirms, then mark dispatched. Commit inbox deduplication plus the local effect/job before acknowledgement. Retain event history and distinguish event-ID deduplication from business-effect uniqueness. Invalid/unsupported payloads are parked; bounded broker redelivery has a dead queue.

## Alternatives

Direct HTTP dual writes risk state/event disagreement. Broker-only deduplication cannot cover a republished business fact under a new event ID.

## Consequences

At-least-once transport requires idempotent effects. Broker notices wake workers, but PostgreSQL remains the work authority. Mixed old/new event compatibility and host-loss HA are not demonstrated.

## Scenario and invariant

Retries and reordering across scenarios 1/4/7/10/11; scenario 17 remains unimplemented beyond parking unsupported versions.

## Validation evidence

`src/events.ts`, `src/broker.ts`, owner runtime migrations, `docs/events.md`; historical baseline exercises broker pipeline. Allocation-native evidence explicitly excludes broker testing.

[Decision index](README.md) · [Evidence ledger](validation.md)
