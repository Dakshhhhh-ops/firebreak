# Firebreak

**Dashboard:** https://firebreak-stellar.vercel.app (incident replay, live shadow log, evidence, limits, and a testnet pool you can attack yourself)

On 22 Feb 2026 a bad USTRY price let an attacker borrow about $10.87M from the YieldBlox pool on Blend. The pool's price check refused the bad price once, then accepted it when it was published a second time. Changing the pool needed a governor vote with a delay of about 7 days.

Firebreak lets a DAO decide in advance what happens in that kind of emergency. The DAO writes a policy for its Blend v2 pool: which price evidence counts, the one protective action allowed, and what recovery needs. After that anyone can call `trigger`. The contract reads the raw Reflector feed itself and decides. Nobody gets a new power to do anything else.

**Where it helps.** Blend's own price check refuses a single bad print as well as Firebreak does. Firebreak adds protection when the bad price is published again (as on 22 Feb), when the price moves in steps or a fast ramp, and when the check is switched off (YieldBlox had it off for XLM and AQUA). In the replay of 22 Feb on Blend's own code, a `trigger` within 327 s of the first bad round blocks all three borrows, $10.87M.

## The incident, 22 Feb 2026 (UTC)

| Time | Ledger | Event |
|---|---|---|
| 00:10:21 | 61340263 | 0.05 USTRY bought at 106.74 USDC on the Stellar DEX (previous trade 1.057) |
| 00:15:22 | 61340315 | Reflector publishes 106.74. The pool's price adapter refuses it against the previous round |
| 00:20:27 | 61340367 | Reflector publishes 106.74 again. The adapter accepts it, because it equals the previous round |
| 00:20:50 | 61340371 | Borrow 1: 14,000 USDC |
| 00:22:09 | 61340384 | Borrow 2: 1,000,196 USDC |
| 00:24:27 | 61340408 | Borrow 3: 61,249,278 XLM |
| 01:35:38 | 61341144 | The pool goes on ice through Blend's backstop rules, not through its admin |

Sources: [stellarindex.io incident page](https://stellarindex.io/incidents/2026-02-22-yieldblox-pool-oracle-exploit/) and the transactions in `fixtures/yieldblox-2026-02`.

## How it works

1. The DAO hands the pool's admin role to `firebreak-guardian`, which lets only the DAO call Blend's admin functions. The engine may only freeze the pool and lift its own freeze.
2. The DAO sets a policy per (pool, asset) in `firebreak-policy`. A policy starts in Shadow mode. Only the DAO can switch it to Active.
3. Anyone calls `trigger`. The contract reads the last rounds of the raw Reflector feed and compares the newest price with the median of the earlier ones (optionally also with independent reference prices).
4. Shadow mode only records an incident. Active mode puts the pool on ice (Blend status 2): no new borrows, while withdraw and repay keep working. A policy can choose status 4 instead, which also stops new supply.
5. Anyone can call `recover`. It reopens the pool only after a minimum hold and 6 normal rounds in a row near the price stored at the trip. Otherwise the DAO decides.

There are no keepers, tokens, timers, cooldowns or upgrade functions. The full rules are in [docs/SPEC.md](docs/SPEC.md) and [docs/handoff/contracts.md](docs/handoff/contracts.md).

## Results

All numbers come from `eval/`. [eval/README.md](eval/README.md) explains each one.

**The incident is not unseen data.** The median rule was designed after the incident was public. The thresholds (19 rounds, 7.5%) were then chosen only on rounds before 21 Feb 2026 00:00 UTC and committed in `f97b9de` before the holdout was run. They have not changed since. The holdout (21 Feb to 21 Dec 2026, 87,339 rounds) includes the incident.

**Replay of 22 Feb on Blend's own WASM.** Two identical pools, one with Firebreak. The seconds are how long whoever calls `trigger` takes.

| After the first bad round (00:15:22) | After the accepted round (00:20:27) | Blocked |
|---|---|---|
| 0 to 327 s | 0 to 22 s | All three borrows, $10.87M |
| 328 to 406 s | 23 to 101 s | Borrows 2 and 3, $10.86M |
| 407 to 544 s | 102 to 239 s | Borrow 3, $9.86M |
| 545 s and later | 240 s and later | Nothing |

This is a reconstruction. Real: the pool and adapter WASM as deployed, every recorded USTRY and XLM round, the attacker's 12 pool requests with amounts and order. Reconstructed: pool liquidity, the USTRY collateral factor (0.90), the backstop and the feed contract. Assumed: the attacker keeps the same timing and order, and the trigger lands at the chosen second. It is not a replay of the full ledger state.

**Ten months of holdout, the six YieldBlox reserves.** 9 freezes: the known incident, 3 other bad prints (one was AQUA published 94 times too high on 19 May) and 5 false alarms, 4 of them on XLM. New borrowing would have been off for 33 asset-hours in ten months, 27 of them from one XLM freeze.

**Compared with Blend's own check.** On single bad prints Blend's previous-round check does as well: it refused the first bad round of all four bad prints and had no false alarms. Firebreak does not beat it there. Firebreak helps when the bad price is published again (as on 22 Feb), when the price moves in steps or a ramp, or when the check is not configured (YieldBlox had it off for XLM and AQUA).

**Generated attacks.** 12 shapes, 3 sizes, 40 starting points on each reserve, none used to pick the numbers. Firebreak catches single spikes, double prints, long poisoning, fast ramps and fast staircases in time. It misses slow ramps, 7% steps every 55 minutes (caught in about a fifth of runs) and a jump after 100 minutes of silence. The full matrix, misses included, is in eval/README.md.

**Where the rule does not fit.** With these thresholds and no reference price, 26 of 44 assets fail the fit test, 7 are borderline and 11 pass. Thin markets trip too often.

A second experiment adds a reference price. It was made after seeing the holdout, so it is not blind. See the last section of eval/README.md.

## Run it yourself

Needs Rust 1.100.1 (pinned in `rust-toolchain.toml`), Node 22 or newer, and for contract WASM builds stellar-cli 30.0.1.

```sh
make demo     # offline: replays the Feb 2026 YieldBlox feed through the trigger bot
make test     # contract, Rust and JS tests
make verify   # online: checks every testnet ID, transaction hash and WASM hash in deployments/testnet.json
make eval     # offline: recomputes eval/results.json from the committed price history
make replay   # offline: recomputes eval/replay-yieldblox.json on Blend's own WASM, about 70 s
```

Without `make` (for example on Windows), run the same commands directly:

```sh
cargo run --locked -q -p firebreak-watcher -- replay-feed                     # demo
cargo test --locked -p firebreak-core -p firebreak-guardian -p firebreak-policy -p thin-market-oracle
cargo test --locked --release -p firebreak-watcher -p firebreak-backfill -p firebreak-replay-lab
bash scripts/verify.sh                                                       # verify (Git Bash)
cargo run --locked --release -p firebreak-backfill --bin evaluate           # eval
cargo run --locked --release -p firebreak-replay-lab                        # replay
```

`bash scripts/verify.sh --offline` checks the saved transaction envelopes without the network, for use after a testnet reset.

The contract build is reproducible. With the pinned Rust and stellar-cli, building the deployed commit gives the WASM hashes listed in `deployments/testnet.json` (copies of the deployed WASMs are in `deployments/wasm/`):

```sh
stellar contract build --locked --package <name> --out-dir <dir>
```

Compare the file in `<dir>` or the "Wasm Hash" line the command prints. The file left in `target/wasm32v1-none/release` is the unoptimised one and has a different hash.

## Testnet

Contract IDs, WASM hashes and every transaction are in [deployments/testnet.json](deployments/testnet.json), with what the RPC returned for each in `deployments/evidence/`. IDs change on every fresh deploy, so read them from the file and check them with `make verify`.

The recorded scenario on the main pool, every step sent by an outsider unless it says otherwise: `trigger` at a normal price is refused; a bad price is published (106.74 after 1.057); `trigger` in Shadow records an incident and leaves the pool alone; the DAO switches the policy to Active; `trigger` puts the pool on ice (Blend status Admin_On_Ice); a 50,000 tUSDC borrow that simulated fine before the freeze now fails with Blend error 1206 (InvalidPoolStatus); a supplier withdraws and a borrower repays while frozen; an outsider's direct call to the guardian to unfreeze the pool is refused; `recover` reopens the pool after 6 normal rounds and a hold of 360 ledgers (about 30 minutes); a borrow works again. After the redeploy of 22 Dec 2026, `make verify` ran 353 checks against the network with 0 failures.

**The bot.** `firebreak-watcher run` was pointed at the main pool and a bad price was published five times. The bot's `trigger` landed 40 s (8 ledgers) after the bad price in the first run and 5 s (1 ledger) after it in the other four. In the first run the bot's first check was already at a tripped ledger, 7 ledgers after the price, so the 40 s includes the time before it was looking. These are five runs on testnet, not a guarantee. The records are in `scenario.bot`. The bot signs testnet transactions only, by design. On mainnet it runs as `firebreak-watcher shadow`, which only reads Reflector's feed and records what it would have done in `eval/live-shadow.jsonl`; it sends nothing.

**Cost.** The heaviest call is a `recover` on a pool with the maximum of 8 Active policies, each with its own feed and four references. Measured on the built WASMs: 57M instructions, 118 ledger entries and 26 MB of memory. Mainnet allows 400M, 400 and 40 MiB per transaction (read on 22 Dec 2026). `trigger` used 11M instructions and 30 entries. The test is `the_costliest_calls_fit_in_a_transaction`, run with `FIREBREAK_WASM_DIR=deployments/wasm`.

**The sandbox: try it yourself.** A second pool, with its own guardian, policy engine and test feed, runs the same Blend pool WASM with the policy already Active. A visitor needs only a testnet wallet funded by friendbot: no trustline and no key of ours. They can write a normal or a bad price history to the test feed, supply 100 XLM as collateral, see that a 5,000 sUSD borrow would go through at the bad price (simulated, not sent), call `trigger` to freeze the pool, watch the same borrow be refused with error 1206, write normal prices again, call `recover` and borrow. A recorded visitor run is in `sandbox.walkthrough`, and the step-by-step calls are in [docs/handoff/chain-tools.md](docs/handoff/chain-tools.md). Two differences from the main pool: the recovery hold is 3 ledgers instead of 360, and the pool and feed are shared, so people using it at the same time see each other's prices and freezes. If you find it frozen or at a bad price, write a normal history and recover.

**Stale prices.** Blend treats a test feed price older than 24 hours as stale, and borrows on the main pool then fail with error 1210. `scripts/scenario-testnet.sh price` publishes a fresh normal price on the main feed. The sandbox does not need this, because visitors write their own prices; 10 minutes after the last write, `trigger` there refuses the price as stale until someone writes again.

What it runs on:
- Our own deployment of Blend v2 on testnet, using the mainnet Blend pool WASM.
- A test price feed we write ourselves, labelled as such. Its prices are invented.
- The DAO is a plain account, not a governor.

## What this is not

- Not audited. Not for real deposits.
- Not a guarantee. It is reactive: nothing makes a trigger land before a borrow in the same ledger. We report response times.
- Not better than Blend's own check on a single bad print.
- Not a fix for slow drift, for a feed poisoned for more than half its window without a reference, or for a jump after a long silence.
- Not a way to stop liquidations at a manipulated low price. Blend has no status that does.
- Not cheap to keep open on thin markets: one cheap trade can force a false freeze. Withdraw and repay stay open.
- Not usable by pools whose admin is locked.

Every claim above maps to a file or command in [CLAIMS.md](CLAIMS.md). Review findings and known limits are in [SECURITY.md](SECURITY.md).

## Layout

| Folder | What |
|---|---|
| `contracts/firebreak-core` | The pure decision rule, shared by contract, bot, evaluation and replay |
| `contracts/firebreak-guardian` | The pool's admin |
| `contracts/firebreak-policy` | The policy engine: `trigger`, `recover`, `resolve` |
| `contracts/fixtures/thin-market-oracle` | The test price feed |
| `crates/watcher` | The trigger bot (`firebreak-watcher`) |
| `crates/backfill`, `crates/replay-lab` | Evaluation and replay |
| `packages/web` | The dashboard |
| `packages/sdk`, `packages/census`, `scripts/` | Chain tools, mainnet census, deploy and verify |

MIT licence.
