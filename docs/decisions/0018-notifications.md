# ADR 0018: Receipt-based notification fallback

Status: **Approved roadmap, not implemented**. Recorded 6 December 2026.

## Context

Vendor acceptance is not delivery, and a rate-limited channel alone cannot establish reachability.

## Decision

Use durable intent identity per candidate/result revision/channel, stable provider idempotency keys, per-channel rate limits and authenticated receipt reconciliation. Treat accepted/unknown as unresolved; after a receipt deadline choose an approved fallback channel, retain all attempts and escalate unreached candidates. Delayed receipts update evidence without generating another send on the same channel.

## Alternatives

Fire-and-forget acceptance misses silent drops. Blind same-channel retries can duplicate delivery. Notification of every calculation-ready event can reveal unpublished results.

## Consequences

Channels/contact policy, receipt deadlines and fallback timing require explicit user approval before any account/workflow change. This ADR grants no send authorization. Delivery cannot be guaranteed when providers and candidates are unreachable; report unresolved cases. No validated notification review findings or runtime evidence were available.

## Scenario and invariant

Scenario 13 and invariant 9; release-gated intents and no duplicate logical send per channel, conditional on provider deduplication.

## Validation evidence

No notification vendors, ledgers or simulator are implemented. Pending: rate cap, silent-drop receipt timeout, late receipt after fallback, duplicate callback, worker death after provider acceptance and unreachable escalation tests. No external sends occurred.

[Decision index](README.md) · [Evidence ledger](validation.md)
