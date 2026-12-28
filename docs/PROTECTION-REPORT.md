# Firebreak integration report

**Recommendation — keep V2 in use on testnet and the candidate in private trials.** The deployment check [matched the recorded binaries](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52285529255). An independent audit and agreement from a pool owner are outstanding.

The integration includes [main through 6ae7619](https://github.com/Dakshhhhh-ops/firebreak/tree/6ae7619), including the app adapter, loan log, revised homepage and consolidated transaction records. The [local trial record](pilot-report.json) identifies the exact candidate tested at e067994. Its deployment match flag is for the default V2 build. The candidate has its own hash.

## P0 — capacity, price sources and review

| Question | What changed | What remains |
|---|---|---|
| Can one borrower use the entire hourly allowance at once? | An optional guard caps a debtor and limits total outflow over shorter intervals. A refused operation restores balances and counters together. | Multiple accounts and sustained demand can still consume capacity. Each shorter bucket also counts its predecessor. |
| What if two quotes agree on the wrong price? | A guarded asset requires a separate fresh witness. A local test moved both other prices together and the witness stopped the loan. | Different addresses can share an upstream market. Three bad quotes can still agree. A missing witness can also delay an honest loan. |
| What happened to the previous 173 reports? | [Internal review](READINESS-REVIEW.md) reconciled the baseline. Tooling now uses serialized record updates, a checkout-local work folder and exact URL origins. | [Scanner register](OUTSIDE-CHECKS.md) separates the default build from the additional candidate findings. A scan does not establish contract safety. |
| Can the site explain these boundaries consistently? | All 12 routes share the same theme. The two experimental routes keep their warnings and direct URLs. | The public demonstration describes the existing testnet contracts. |

## P1 — legitimate borrowing and pool integration

- A test supplied separate price history when the pool quote stayed flat. Missing history blocked the first loan, sufficient corroboration allowed it, and a later mismatch blocked borrowing. The [historical sample](../eval/real-loans/README.md) still has 38 unjudgeable loans. No historical improvement percentage is claimed.
- A routed collateral exit that leaves debt and removes collateral after a failed price check now rolls back in the candidate. The same local test confirms a direct exit is still possible on a status-only pool. Full enforcement needs broader pool authority.
- The pool checker exports an offline review draft with reserve addresses, gaps and missing permissions. The app adapter keeps its deployed-code allowlist. No candidate hash was granted public trust.

## P2 — operational evidence

The [private trial guide](PRIVATE-PILOT.md) covers deployment boundaries, operator setup, rollback and audit scope. The script ran five named WASM checks on a clean revision with simulated users. No public funds, production keys or live borrowing were involved. No auditor or pool operator has signed off.

## Validation

| Area | Local result |
|---|---|
| Web, SDK, census and app adapter | 121, 80, 66 and 16 passing tests respectively |
| Historical log, second-source checks and record locking | 20 passing Node tests |
| Web production build and browser navigation | 12 routes at 360, 768, 961 and 1366 pixels, plus Chrome and WebKit walkthrough checks |
| Rust | Workspace tests passed during integration. The alternate BLNT case passed separately. A test that submits a testnet transaction was skipped. |
| Release split | Default and candidate switch tests passed. Four guard tests passed natively and the five-case local WASM trial passed. |
| Recorded evidence | All 25 altered copies were detected by the offline verification tests. |
| Evidence | Documentation and comparison checks passed. Mutation definitions were checked for applicability. The full mutation campaign was not repeated. |

These runs overlap. Summing them would overstate the number of independent checks.
