# ADR 0019: Credentials authority, QR process and revocation fence

Status: **Approved, not implemented beyond current authority**. Recorded 6 December 2026.

## Context

An asynchronous QR projection can continue validating a withdrawn card during an outage.

## Decision

Keep credentials as validity authority and plan a separate QR API process using only its owner database. Accept photo changes there: commit new inputs, immediate default revocation and urgent job atomically. Add min_valid_version so a stale bulk completion cannot resurrect a revoked card. Credentials alone numbers card generations; seatRevision and photo version are separate input counters. Build from latest requested inputs, not active inputs. Allow atomic replacement only for server-classified ordinary safe reprints.

## Alternatives

A serving QR projection adds acknowledgement hops. Checking only active_id or clearing it without a fence allows stale activation. One counter shared across owners can discard a valid seat change.

## Consequences

Photo changes may temporarily leave no valid card. Cross-owner cancellation stays pending until credentials acknowledges revocation; upstream acceptance cannot claim immediate effectiveness. Reserved urgent capacity is future work; existing priority does not preempt running jobs. Offline PDFs cannot be revoked.

## Scenario and invariant

Scenarios 3/5, invariant 8; photo default is immediate. Any new photo cutoff is a proposal requiring policy approval, not part of this decision.

## Validation evidence

`src/cards.ts` currently has active_id authority and authorization-before-cache, but no update route/fence/separate QR mode. Pending: stale completion after revoke, duplicate photo hash, two photo changes, safety then atomic reprint, event permutations, candidate isolation and unchanged-other-card tests.

[Decision index](README.md) · [Evidence ledger](validation.md)
