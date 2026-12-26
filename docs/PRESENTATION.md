# Firebreak demo · three minutes

**Opening line**

> If a loan can settle before the alarm arrives, when should a lending pool check its prices?

**What to show**

Use the local build on this branch. Run `npm run dev --prefix packages/web` and keep three tabs ready at the printed address. Use `/#/replay`, `/#/risk`, and `/#/resilience`. No wallet or public RPC is needed for these examples. Keep the native integration test output open in a terminal.

| Time | On screen | Suggested narration |
|---|---|---|
| 0:00–0:25 | Overview and February timeline | “YieldBlox accepted a price that made collateral appear much more valuable. Borrowing happened before governance could respond. Firebreak lets pool owners decide the emergency rules in advance.” |
| 0:25–0:55 | Resilience Lab → Transaction order | “Move the response from 500 to 2,500 milliseconds. The model puts a loan at 2,000 milliseconds. A later freeze cannot reverse it.” Point out that the timing is illustrative. |
| 0:55–1:40 | Risk → Reset limits | “Here is a saved XLM market observation. The prices differ by about 9.90 basis points. Within 1% of the best bid, we can see about 97,612 USDC of buying interest.” Select the 0.25% row. “Now only about 8,208 USDC qualifies. Our 50,000 USDC requirement fails even though the prices stayed exactly the same.” |
| 1:40–2:00 | Risk → Inspect the recorded sources | Show the two contract IDs, Coinbase trade and ledger. “Two feeds share a provider. We also captured a separate exchange trade. Download the inputs and check the calculation.” |
| 2:00–2:40 | Terminal → compiled integration tests | “In a newly configured Blend pool the price check runs during the loan itself. With disagreement, the control accepted the loan. The protected pool refused it, the borrower balance stayed unchanged and repayment succeeded. We ran this locally using Blend’s actual pool bytecode.” |
| 2:40–3:00 | Resilience Lab → Repeated incidents | “Three openings in an hour raise a review flag. The next genuine emergency is still actionable. Existing pools can consider the guardian. New pools can evaluate the inline adapter.” |

## Prepare the proof

Run the two Stellar builds in [the technical guide](RISK-AND-NATIVE.md#reproduce-the-integration) before the presentation. With both WASMs ready, run the five tests from PowerShell:

```powershell
$env:FIREBREAK_WASM_DIR = (Resolve-Path target/wasm32v1-none/release).Path
try { cargo test --locked -p firebreak-native } finally { Remove-Item Env:FIREBREAK_WASM_DIR }
```

Show the assertions in [the test source](../contracts/firebreak-native/src/test.rs) alongside the results. The control and protected pool each process a direct 10-token borrowing request using test collateral. This demonstrates how a disagreement changes the result. It does not measure how much money would have been saved in February.

## Likely questions

**Why keep the watcher?** Existing eligible pools can use administrative restrictions. The inline adapter requires a new compatible oracle configuration. Each integration serves a different deployment situation.

**Could someone spam the alarm?** A repeated trigger cannot reset the original hold. The watcher deduplicates redundant work. Recurring real price disturbances can still keep the pool restricted. A review flag gives operators visibility while preserving trigger availability.

**Is the dashboard live?** It replays a recorded market. The displayed timestamp and source IDs identify the observation. The capture script can refresh it. Do not refresh just before judging without updating the numbers above.

**Who verifies liquidity?** The browser sums recorded Stellar bids. The local adapter trusts a separately authorized reporter for depth in USD cents. No mainnet reporter is deployed. An order can disappear before execution.

**Does this eliminate every race?** A required price read checks the evidence during execution. The original guardian still sends a separate transaction. Neither approach guarantees correct market data.

**What if both price providers fail?** The prototype withholds pricing when it cannot establish the required evidence. This can disrupt other price-dependent actions. The production question is how to preserve safe exits under those conditions.

## Evidence labels to keep visible

- **Recorded mainnet** for the risk snapshot. It makes no claims about current liquidity.
- **Simulation** for the lab's response times and repeated alarm scenarios.
- **Local integration** for the new adapter and the five compiled WASM cases.
- **Testnet** for the earlier guardian transaction proofs in [JUDGE.md](../JUDGE.md). The new adapter has no public deployment record.

If browser access is unavailable, open [the saved evidence](../eval/risk-snapshot.json) and the [depth calculation](../packages/web/src/lib/depth.ts) beside the test results. Close with the distinction between seeing a risk and enforcing a decision at the moment of borrowing.
