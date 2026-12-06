# Allocation decisions (compatibility entry point)

The decision records now live in the [ADR index](decisions/README.md). Existing allocation policy, constraints, evidence and limitations are preserved in:

- [0004: V1/V2, free-first and deferred D-lex](decisions/0004-allocation-policy.md)
- [0005: Staged shortfalls and canonical input versions](decisions/0005-allocation-shortfalls.md)
- [0006: Durable verification and tamper detection](decisions/0006-allocation-verification.md)
- [0020: Future same-shift cancellation phases](decisions/0020-cancellation.md)
- [Validation ledger and integration limits](decisions/validation.md)

Allocation-native results cover the isolated PostgreSQL worker and planner fixtures. Scenario 2 passed in the combined portless regression on `e50cd50` with a durable verification job and `matches:true`. Execution at 900,000 candidates remains unmeasured. [Validation ledger](decisions/validation.md)
