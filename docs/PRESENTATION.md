# Firebreak demo · three minutes

**Show the price door first.** Open [the door page](https://firebreak-stellar.vercel.app/#/door), press **Try to rob both pools** and talk while it runs, about a minute. One pool pays the attacker, the other refuses, and every answer links to its transaction. The rest of this page is the emergency stop's walkthrough, which also works offline.

**Opening line**

> A supplier wants to withdraw while a borrower asks for 50,000 tokens against an inflated price. Which transaction should the pool let through?

Firebreak has two testnet paths. The [price door](DOOR.md) is a lock on a new Blend pool that opens only for a loan whose prices passed. The emergency stop lets an existing pool set rules in advance, then anyone can request a check. The dry run below follows the emergency stop. The [judge guide](../JUDGE.md) covers both live demos.

**If you have 30 seconds** press **Play dry run** on the overview, then select **Borrow** and **Exit**. Show the two ledger links. Say “In this staged Stellar testnet run, Blend refused the loan and let the supplier withdraw. The order matters. A stop that lands after the loan cannot undo it.” End on **Recover**. The [README capture](img/dry-run.gif) works offline.

**Choose the follow-up by audience**

| Audience | Ask | Show |
|---|---|---|
| First-time visitor | Why would a high price cause a loss? | The Replay slider. Inflated collateral lets someone borrow too much against too little value. |
| Judge | What can I verify independently? | Open Proof and compare the refused loan with the successful withdrawal. Public checks need network access. |
| Pool owner | Who could change my pool? | Check a pool, the needed signatures and the policy in Shadow mode. Discuss rollback and the risks of granting status control. |
| Watcher operator | What if my process dies? | Local failover in the Resilience Lab, then the [restart check](OPERATIONS.md#inspect-testnet-without-a-signing-key). |
| Developer | Where does the price check happen? | Follow the [contract diagram](../packages/web/public/decision.svg), then compare the guardian transaction with the inline local adapter below. |

**What to show**

Use the local build on this branch. Run `npm run dev --prefix packages/web` and keep four tabs ready at the printed address. Use `/#/overview/dry-run`, `/#/replay`, `/#/risk`, and `/#/resilience`. No wallet or public RPC is needed for these examples. Keep the native integration test output open in a terminal.

| Time | On screen | Suggested narration |
|---|---|---|
| 0:00–0:25 | Overview → Dry run → Borrow → Exit | Ask the opening question. Show the two decisions. Identify the amounts as staged test tokens. |
| 0:25–0:40 | Replay → YieldBlox | “The first loan came 23 seconds after the pool accepted the price. All three loans were out within 217 seconds. Borrowing stopped 71 minutes after the last one.” |
| 0:40–0:55 | Resilience Lab → Transaction order | “Move the response from 500 to 2,500 milliseconds. The model puts a loan at 2,000 milliseconds. A later freeze cannot reverse it.” Explain that this is a model. Stellar shuffles transactions within a ledger. The prepared attacker won 26 of 40 counted races. |
| 0:55–1:40 | Risk → Reset limits | “Here is a saved XLM market observation. The prices differ by about 9.90 basis points. Within 1% of the best bid, we can see about 97,612 USDC of buying interest.” Select the 0.25% row. “Now only about 8,208 USDC qualifies. Our 50,000 USDC requirement fails even though the prices stayed exactly the same.” |
| 1:40–2:00 | Risk → Inspect the recorded sources | Show the two contract IDs, Coinbase trade and ledger. “Two feeds share a provider. We also captured a separate exchange trade. Download the inputs and check the calculation.” |
| 2:00–2:40 | Terminal → compiled integration tests | “In a newly configured Blend pool the price check runs during the loan itself. With disagreement, the control accepted the loan. The protected pool refused it, the borrower balance stayed unchanged and repayment succeeded. We ran this locally using Blend’s actual pool bytecode.” |
| 2:40–3:00 | Resilience Lab → Repeated incidents | “Three openings in an hour raise a review flag. The next genuine emergency is still actionable. Existing pools can consider the guardian. New pools can evaluate the inline adapter.” |

## Six steps without animation

The walkthrough follows one staged sequence on the main Firebreak test pool. The public sandbox, February reconstruction and repeated-price trials are separate experiments. The carousel advances at reading pace. The ledger links show actual transaction times.

| Step | What happened | Testnet receipt |
|---|---|---|
| Normal | The contract refused a trigger at a normal price. | [46c95432](https://stellar.expert/explorer/testnet/tx/46c9543246cb7cb69e136a9f59efad8726434ece415323ea5c850cd366316377) |
| Shadow | A price jump from 1.057 to 106.74 opened a record with borrowing still available. | [44592280](https://stellar.expert/explorer/testnet/tx/44592280759c340ab4c8252c9b5d41fdc7adb3d9f758662655ffc6a3d004d527) · [d2abd1aa](https://stellar.expert/explorer/testnet/tx/d2abd1aae20368c761b0e153edf5eb6df44c88e35a9911e8d4aa7089bd7c48c9) |
| Trigger | After the owners promoted the policy to Active, an outside caller stopped new borrowing. | [fa508ca2](https://stellar.expert/explorer/testnet/tx/fa508ca2ac50fe9b4dcc7d56a65c9f31fd7ed203377a632663bf7bb0dcae082c) · [0e03b418](https://stellar.expert/explorer/testnet/tx/0e03b4184eca856b9cfcbfc428d890bb6808ae658a088c6474b519da9d4ba32b) |
| Borrow | A 50,000 tUSDC loan had simulated successfully before the stop. Blend refused it after the stop. | [28db3de8](https://stellar.expert/explorer/testnet/tx/28db3de833c6a8eed15ba8fe1223c2fed37e002f98ef35c0e4ffcbb103f6426e) |
| Exit | A supplier withdrew 1,000 tUSDC and a borrower repaid 1 tUSDC. The guardian refused an unauthorized attempt to reopen. | [e8b6aeea](https://stellar.expert/explorer/testnet/tx/e8b6aeea677ababa08c480041186127cfbc3c4c3dfe257fda87f54c0fee18606) · [035fcf1f](https://stellar.expert/explorer/testnet/tx/035fcf1f9db460ba793f5039f3342f4d3d724cf08272647ba3324b8a3b6ec6a7) · [9cf17d48](https://stellar.expert/explorer/testnet/tx/9cf17d48a4824428fa395a8cc0d4f789df33b84b46d63cfe25878112ec9106fc) |
| Recover | After six clean rounds and the minimum hold, recovery succeeded. A 10 tUSDC loan then went through. | [4ab04a38](https://stellar.expert/explorer/testnet/tx/4ab04a38cc44d16ba0aa3aba89b1848d6e441e36ceec68efbf39ad2710be8fc8) · [c932f645](https://stellar.expert/explorer/testnet/tx/c932f6455ae79ed28f6bc01f7a80ed8464a8fc1a523e63f0a9216bedb366ac79) |

**Keep the comparison beside the demo.** In 20 staged repeated-price trials Blend’s first-round rejection allowed Firebreak to act. The control paid out 20 times and the guarded pool paid out zero times. In the [separate one-on-one races](RACE.md), the prepared attacker won 26 of 40. Never describe the repeated-price result as a general success rate.

## Rebuild the walkthrough

After installing web dependencies, use Playwright Chromium or set `BROWSER_CHANNEL` to `chrome` for installed Chrome. The capture command runs the browser checks first. It starts a temporary local preview, blocks external requests and records the six chapters into [docs/img/dry-run.gif](img/dry-run.gif). The GitHub GIF loops. The web player supports arrow keys and swipes. Reduced motion opens at the first step for manual navigation.

```sh
npm run build --prefix packages/web
npm run test:story --prefix packages/web
npm run capture:story --prefix packages/web
node scripts/proof-table.ts --check
```

## Prepare the proof

Run the two Stellar builds in [the technical guide](../experiments/RISK-AND-NATIVE.md#reproduce-the-integration) before the presentation. With both WASMs ready, run the six tests from PowerShell:

```powershell
$env:FIREBREAK_WASM_DIR = (Resolve-Path target/wasm32v1-none/release).Path
try { cargo test --locked -p firebreak-native } finally { Remove-Item Env:FIREBREAK_WASM_DIR }
```

Show the assertions in [the test source](../experiments/firebreak-native/src/test.rs) alongside the results. The control and protected pool each process a direct 10-token borrowing request using test collateral. This demonstrates how a disagreement changes the result. It does not measure how much money would have been saved in February.

## Optional evidence walkthrough

If the judges ask what you have measured, switch to **Historical replay**. Select the first accepted round and press **Tie the first loan**. The first loan passes at 23 seconds. Change the start to the first abnormal round and repeat. The same loan is now 328 seconds away. Explain which data came from the chain and which assumptions the replay uses.

Then open **Local failover**. Across 20 cycles the operators took turns going offline. A second watcher triggered while the first was unavailable. The figures measure local calls in a test harness, excluding signing and public network latency.

For a restart demonstration, run the two [read-only commands](OPERATIONS.md#inspect-testnet-without-a-signing-key). Repeat reconciliation against the same file. Show the checkpoint and notice history. Use the saved browser views if public RPC is unavailable.

For separate positions, show the test named unrelated_collateral_can_still_borrow_in_the_same_pool. A USTRY-backed loan fails while a different XLM-backed borrower receives 10 USDC. This result applies to a newly configured test pool. It does not give existing pools a per-reserve switch.

## Likely questions

**Why keep the watcher?** The price door needs full admin control. Existing eligible pools can use administrative restrictions. The inline adapter requires a new compatible oracle configuration. Each integration serves a different deployment situation.

**Could someone spam the alarm?** A repeated trigger cannot reset the original hold. The watcher deduplicates redundant work. Recurring real price disturbances can still keep the pool restricted. A review flag gives operators visibility while preserving trigger availability.

**Is the Risk dashboard live?** It replays a recorded market. The displayed timestamp and source IDs identify the observation. The capture script can refresh it. Do not refresh just before judging without updating the numbers above.

**Who verifies liquidity?** The browser sums recorded Stellar bids. The local adapter trusts a separately authorized reporter for depth in USD cents. No mainnet reporter is deployed. An order can disappear before execution.

**Does this eliminate every race?** A required price read checks the evidence during execution. The original guardian still sends a separate transaction. Neither approach guarantees correct market data.

**What if both price providers fail?** The prototype withholds pricing when it cannot establish the required evidence. This can disrupt other price-dependent actions. The production question is how to preserve safe exits under those conditions.

## Evidence labels to keep visible

- **Recorded mainnet** for the risk snapshot. It makes no claims about current liquidity.
- **Simulation** for the lab's response times and repeated alarm scenarios.
- **Local integration** for the new adapter and the six compiled adapter cases.
- **Testnet** for the earlier guardian transaction proofs in [JUDGE.md](../JUDGE.md). The new adapter has no public deployment record.

If browser access is unavailable, open [the saved evidence](../eval/risk-snapshot.json) and the [depth calculation](../packages/web/src/lib/depth.ts) beside the test results. Close with the distinction between seeing a risk and enforcing a decision at the moment of borrowing.
