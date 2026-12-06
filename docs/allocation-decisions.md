# Allocation decisions (compatibility entry point)

The decision records now live in the [ADR index](decisions/README.md). Existing allocation policy, constraints, evidence and limitations are preserved in:

- [0004: V1/V2, free-first and deferred D-lex](decisions/0004-allocation-policy.md)
- [0005: Staged shortfalls and canonical input versions](decisions/0005-allocation-shortfalls.md)
- [0006: Durable verification and tamper detection](decisions/0006-allocation-verification.md)
- [0020: Future same-shift cancellation phases](decisions/0020-cancellation.md)
- [Validation ledger and integration limits](decisions/validation.md)

Allocation-native results do not establish a host/broker or 900k pass. The separate unmerged serving extension failed host scenario 12 preparation with HTTP 409 after test pollution; the isolation fix awaits a fresh database rerun.
