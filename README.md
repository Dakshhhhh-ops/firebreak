# Firebreak for Blend pools: an oracle brake

Built for [Stellar Hacks: Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit), December 2026.

On 22 Feb 2026 one bad price let an attacker borrow about $10.87M from a lending pool on Stellar. The pool's owners needed about 7 days to change anything.

Firebreak is an emergency brake for Blend v2 lending pools on Stellar. A pool's owners decide in advance which price evidence counts and which one protective action is allowed. When that evidence is on-chain, anyone can trigger the action. It stops new borrowing, while withdraw and repay keep working.

**Which working pool could use this? Fixed v2.1.** It is the largest of the six opened Blend pools in our census and the only one with borrowing on: $94.17M supplied and $12.50M borrowed at ledger 66152366 (23 Dec 2026, 19:14 UTC). Four of its owners' seven signatures could install Firebreak. Watching it needs nobody's permission, and we already do.

**Its owners already do this by hand.** The same 4-of-7 group set this pool's status through its admin contract on [4 November](https://stellar.expert/explorer/public/tx/64c0d59f73b0c8fa428692347022037356cd235a6b2cee3a276a7c64009f0bbe) and [10 November 2026](https://stellar.expert/explorer/public/tx/5dd362339f74f52ecbb6415d81a072a7c4c0943127c1a8c77823559ad524bb06), four signatures each time. Both calls opened borrowing; the ledger doesn't say why or what the status was before. And the status is the brake they have: a Blend pool's price source can't be changed after it is created, and this pool's admin contract can only set the status.

**"Could" is not "wants to".** Nobody who runs that pool has agreed to Firebreak or been shown to use it. Our own study recommends Shadow only for it, which means watch and record but never act. Firebreak is unaudited and has no contracts on mainnet.

**Dashboard:** https://firebreak-stellar.vercel.app (incident replay, live shadow log, evidence, limits, and a testnet pool you can attack yourself)

**Check a pool:** https://firebreak-stellar.vercel.app/#/check reads any Blend v2 pool from mainnet and says whether it could install Firebreak, who would have to sign, and what for. It needs no wallet and sends nothing.

## Proof

Every line is a real Stellar testnet transaction. "Refused" means the network recorded the attempt and rejected it. Prices are ones we wrote ourselves, to stage the attack.

<!-- proof:start (scripts/proof-table.ts) -->
<!-- proof:end -->

`bash scripts/verify.sh` checks these and every other recorded transaction, contract and code hash against the network.

## Fixed v2.1: what each step takes and gives

| Step | Who has to agree | What it gives |
|---|---|---|
| Watch | Nobody | A record of what the rule would have done at each new price. Nothing is sent and the pool isn't touched |
| Rehearse | Four of seven signers | The policy on-chain in Shadow mode, and a practice hand-over with a throwaway contract, there and back. Firebreak gets no power over the pool |
| Switch on | Four of seven signers | The real hand-over. After it, anyone can stop new borrowing when the evidence trips the owners' policy |
| Take back | Four of seven signers | The owners have direct control again. This also works in the middle of a freeze |

**The route.** The pool's admin is a contract that can set the pool's status and can't hand the pool over. That contract has an owner, a 4-of-7 multisig, and the owner can change. So the guardian contract becomes the owner, and the multisig becomes the guardian's DAO. The guardian tests run this, and the way back, on the mainnet code of both the pool and its admin contract, with mocked signatures and a stand-in backstop. The steps are in [docs/handoff/contracts.md](docs/handoff/contracts.md#a-pool-whose-admin-is-a-status-admin-contract).

**What the owners give up.**
- They are no longer the only ones who set the status. The engine may also put the pool on ice or freeze it, and lift its own freeze.
- Their own status calls go through the guardian, with the same signatures. Tools that call the admin contract directly must change.
- They can't renounce the ownership while the guardian holds it. They would take it back first.
- The hand-over covers every pool behind that admin contract, and the guardian's DAO can't be changed. An offer to a wrong guardian can't be undone once it is accepted, which is why there is a rehearsal.

Firebreak gets no power over the pool's reserves, oracle or other settings.

**What our study of this pool found.** It was made after seeing the data, so it is not blind.
- The feed this pool reads had no bad price we could find in 13 months. Nothing shows that a live policy would have helped, which is why we recommend Shadow only.
- The gap is in the pool's own price check: it accepts one XLM step of up to 60%. A wrong price inside that limit reaches the pool in the same round in which Firebreak can first trip, so it would be a race.
- The XLM rule we chose trips only when a required second price disagrees. It had 0 false alarms in the later 303 days, against 4 without the second price. The same idea failed for EURC, so only XLM uses it.

The full study is in [eval/fixed-v2.1-example.md](eval/fixed-v2.1-example.md).

**The live watch.** From the repo root:

```sh
cargo run --locked --release -p firebreak-watcher -- shadow-pool   # watch mainnet, Ctrl+C to stop
cargo run --locked --release -p firebreak-watcher -- summary       # print the current counts, offline
```

The log is [eval/live-shadow-fixed-v2.1.jsonl](eval/live-shadow-fixed-v2.1.jsonl). At the round of 23 Dec 2026, 19:45 UTC it held 3 live rounds, judged as they arrived, and 2,015 backfilled rounds, fetched and judged afterwards. Neither had a would-be freeze. So few live rounds prove nothing yet. The log grows, so run `summary` for the current counts.

## All six opened pools

From our mainnet census of 24 Dec 2026, read at ledgers 66152365 to 66152378 (23 Dec, 19:14 to 19:15 UTC). On-Ice means no new borrows. Frozen also means no new supply. Withdraw and repay work in both. Dollar values use each pool's own price source.

| Pool | Status | Supplied | Borrowed | Share of backstop queued for withdrawal | What Blend would accept from the admin now | Can install Firebreak | Why |
|---|---|---|---|---|---|---|---|
| FixedV2.1 | Active (0) | $94,167,672 | $12,501,945 | 5.98% | Active, On-Ice, Frozen | Yes | The owner of its admin contract can pass that ownership to the guardian, with 4 of 7 signatures |
| FixedV2 | On-Ice (3) | $9,175,504 | $56,363 | 5.22% | On-Ice, Frozen | No | The admin key is locked. No signer has a weight above 0, so nobody can sign |
| Orbit | Frozen (4) | $190,102 | $189 | 75.21% | Frozen only | Yes | The admin account has enough signer weight |
| YieldBloxV2 | On-Ice (3) | $114,847 | $35,203 | 42.40% | On-Ice, Frozen | Yes | Through a governor vote of about 168 h |
| Etherfuse | Frozen (4) | $13,902 | $1,210 | 53.28% | On-Ice, Frozen | Yes | The admin account has enough signer weight |
| Forex | Frozen (5) | $312, XLM only | $0, XLM only | 94.98% | Frozen only | Yes | The admin account has enough signer weight |

Forex's other three assets have no usable price in its own source. Enough signer weight does not show that anyone still holds the keys.

- **For the four that could install it but have borrowing off,** a brake has nothing to stop today. The use is that when borrowing comes back, it comes back with a brake.
- **Firebreak doesn't reopen a frozen pool.** That stays with the DAO and Blend's own rules, and Firebreak never lifts a freeze it did not set. Blend would refuse Active for all of the six except FixedV2.1. The other five share the old v2 backstop, whose LP token holds only 11.5 BLND and 0.019 USDC, so none of them meets Blend's backstop minimum. Orbit and Forex are also past the 75% queue limit, above which Blend refuses On-Ice too.
- **A new pool** can hand its admin to the guardian at setup, before it opens.

The census also found five more pools: four that were never opened, and one on ice whose admin is a contract we did not analyse. The list may be incomplete, because Blend's pool factories have no list function. The full read, with every pool ID and admin, is in [packages/census/snapshots/census-2026-12-24.md](packages/census/snapshots/census-2026-12-24.md).

## The incident, 22 Feb 2026 (UTC)

On 22 Feb 2026 a bad USTRY price let an attacker borrow about $10.87M from the YieldBlox pool on Blend. The pool's price check refused the bad price once, then accepted it when it was published a second time. Changing the pool needed a governor vote with a delay of about 7 days.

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

**Where it helps.** Blend's own price check refuses a single bad print as well as Firebreak does. Firebreak adds protection when the bad price is published again (as on 22 Feb), when the price moves in steps or a fast ramp, and when the check is switched off (YieldBlox had it off for XLM and AQUA). In the replay of 22 Feb on Blend's own code, a `trigger` within 327 s of the first bad round blocks all three borrows, $10.87M.

## How it works

The DAO is whoever controls the pool today: an account, a multisig or a governor. It writes a policy for its Blend v2 pool: which price evidence counts, the one protective action allowed, and what recovery needs. After that anyone can call `trigger`. The contract reads the raw Reflector feed itself and decides. Nobody gets a new power to do anything else.

1. The DAO hands the pool's admin role to `firebreak-guardian`, which lets only the DAO call Blend's admin functions. If the admin is a pool-status-admin contract, as at Fixed v2.1, the DAO hands over the ownership of that contract instead. The engine may only freeze the pool and lift its own freeze.
2. The DAO sets a policy per (pool, asset) in `firebreak-policy`. A policy starts in Shadow mode. Only the DAO can switch it to Active.
3. Anyone calls `trigger`. The contract reads the last rounds of the raw Reflector feed and compares the newest price with the median of the earlier ones (optionally also with independent reference prices).
4. Shadow mode only records an incident. Active mode puts the pool on ice (Blend status 2): no new borrows, while withdraw and repay keep working. A policy can choose status 4 instead, which also stops new supply.
5. Anyone can call `recover`. It reopens the pool only after a minimum hold and 6 normal rounds in a row near the price stored at the trip. Otherwise the DAO decides. It lifts only a freeze Firebreak set, and Blend's backstop rules still apply.

There are no keepers, tokens, timers, cooldowns or upgrade functions. The full rules are in [docs/SPEC.md](docs/SPEC.md) and [docs/handoff/contracts.md](docs/handoff/contracts.md).

## Results

All numbers come from `eval/`. [eval/README.md](eval/README.md) explains each one.

**The incident is not unseen data.** The median rule was designed after the incident was public. The thresholds (19 rounds, 7.5%) were then chosen only on rounds before 21 Feb 2026 00:00 UTC and committed in `f97b9de` before the holdout was run. They have not changed since. The holdout (21 Feb to 21 Dec 2026, 87,339 rounds) includes the incident.

**Ten months of holdout, the six YieldBlox reserves.** 9 freezes: the known incident, 3 other bad prints (one was AQUA published 94 times too high on 19 May) and 5 false alarms, 4 of them on XLM. New borrowing would have been off for 33 asset-hours in ten months, 27 of them from one XLM freeze.

**Replay of 22 Feb on Blend's own WASM.** Two identical pools, one with Firebreak. The seconds are how long whoever calls `trigger` takes.

| After the first bad round (00:15:22) | After the accepted round (00:20:27) | Blocked |
|---|---|---|
| 0 to 327 s | 0 to 22 s | All three borrows, $10.87M |
| 328 to 406 s | 23 to 101 s | Borrows 2 and 3, $10.86M |
| 407 to 544 s | 102 to 239 s | Borrow 3, $9.86M |
| 545 s and later | 240 s and later | Nothing |

This is a reconstruction. Real: the pool and adapter WASM as deployed, every recorded USTRY and XLM round, the attacker's 12 pool requests with amounts and order. Reconstructed: pool liquidity, the USTRY collateral factor (0.90), the backstop and the feed contract. Assumed: the attacker keeps the same timing and order, and the trigger lands at the chosen second. It is not a replay of the full ledger state.

**An example for Etherfuse's pool.** Example, not endorsed by Etherfuse, and made after seeing the holdout, so it is not blind. We read that pool's five reserves and its oracle from mainnet, wrote one policy per reserve with the frozen thresholds (a required reference for XLM only), and replayed them on the prices the pool really reads. The result is weak evidence. That pool does not read the Stellar-DEX feed the 22 Feb print was on: it reads Reflector's exchange feed for XLM and USDC and an issuer-run feed for CETES, USTRY and TESOURO, which showed 1.058 for USTRY that night. In ten months on those feeds there was no sudden bad print to catch. Firebreak froze once, a false alarm on TESOURO that lasted 7.33 hours, and it did not react to a TESOURO price that stayed up to 12.2% too high for 20 rounds. Without the required reference, XLM would have had 4 false alarms; with it, none. The numbers and the command are in [eval/etherfuse-example.md](eval/etherfuse-example.md).

**Compared with Blend's own check.** On single bad prints Blend's previous-round check does as well: it refused the first bad round of all four bad prints and had no false alarms. Firebreak does not beat it there. Firebreak helps when the bad price is published again (as on 22 Feb), when the price moves in steps or a ramp, or when the check is not configured (YieldBlox had it off for XLM and AQUA).

**Generated attacks.** 12 shapes, 3 sizes, 40 starting points on each reserve, none used to pick the numbers. Firebreak catches single spikes, double prints, long poisoning, fast ramps and fast staircases in time. It misses slow ramps, 7% steps every 55 minutes (caught in about a fifth of runs) and a jump after 100 minutes of silence. The full matrix, misses included, is in eval/README.md.

A second experiment adds a reference price. It was made after seeing the holdout, so it is not blind. See the last section of eval/README.md.

**Where the rule does not fit.** With these thresholds and no reference price, 26 of 44 assets fail the fit test, 7 are borderline and 11 pass. Thin markets trip too often. The 44 do not include oUSD, a reserve of Orbit, or USDx, EURx and GBPx, reserves of Forex.

## How this compares

**Stellar Oracle Shield, by Sun Zu Lab.** It was awarded $120,000 in round 43 of the Stellar Community Fund (SCF #43). [Its public page](https://communityfund.stellar.org/project/stellar-oracle-shield-by-sun-zu-lab-vh0) describes "an independent, real-time oracle quality monitoring and market health assessment platform". [Its submission page](https://communityfund.stellar.org/submissions/recQ4g4OKMNXnHQX4) describes "an oracle risk monitoring and circuit-breaker infrastructure layer" that "protocols can query before accepting oracle-dependent transactions", "returning a status such as healthy, degraded, or unsafe".

Firebreak acts on a Blend pool itself. It uses the admin role Blend already has, or the contract that holds that role, inside limits the DAO set in advance. The pool's code does not change. We found no public code for Oracle Shield and have not tested the two together.

**The Stellar Development Foundation's guidance.** Its [Stellar DeFi Security Standards and Best Practices](https://stellar.org/blog/ecosystem/stellar-defi-security-standards-and-best-practices) asks for "circuit breakers that pause sensitive functions when something looks wrong", and says: "For circuit breakers and emergency pauses: build them, test them, and know who can pull the lever." It also asks for "Clearly scoped emergency powers." and says: "Emergency actions—pausing, freezing, halting—should be narrowly defined and limited to what's needed to stop an incident".

In Firebreak anyone can pull the lever, but only when the on-chain evidence trips the DAO's policy. The engine can then set one status, 2 (On-Ice) or 4 (Frozen), and lift only its own freeze; there is no generic call and no upgrade function.

## Run it yourself

Needs Rust 1.100.1 (pinned in `rust-toolchain.toml`), Node 22 or newer, and for contract WASM builds stellar-cli 30.0.1.

```sh
make demo     # offline: replays the Feb 2026 YieldBlox feed through the trigger bot
make test     # contract, Rust and JS tests
make verify   # online: checks every testnet ID, transaction hash and WASM hash in deployments/testnet.json
make eval     # offline: recomputes eval/results.json from the committed price history
make replay   # offline: recomputes eval/replay-yieldblox.json on Blend's own WASM, about 70 s
make census   # online: reads Blend's mainnet pools again and prints the result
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

**The ownership route.** The Fixed v2.1 route ran on testnet on 23 Dec 2026 (UTC), on our own pool, with the mainnet admin contract's exact code and a real 4-of-7 multisig: a rehearsal with a spare contract, three signatures refused, the hand-over with four, a stop by an outsider, recovery, the owners overruling Firebreak, and the owners taking control back. One person holds all seven test keys. The recovery there is shortened to a hold of 3 ledgers. Every step is under `status_admin` in the file; the main ones are linked in [Proof](#proof).

**The bot.** `firebreak-watcher run` was pointed at the main pool and a bad price was published five times. The bot's `trigger` landed 5 s (1 ledger) after the bad price in all five runs of 23 Dec 2026 (UTC). In the run before it, on 22 Dec, the first of five took 40 s: the price was already bad before the bot started looking. These are five runs on testnet, not a guarantee. The records are in `scenario.bot`. The bot signs testnet transactions only, by design. On mainnet it runs as `firebreak-watcher shadow`, which only reads Reflector's feed and records what it would have done in `eval/live-shadow.jsonl`; it sends nothing.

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
- Not usable by a pool whose admin key is locked, like FixedV2. A pool whose admin is a contract needs one that can hand the role over, such as a governor, or the exact pool-status-admin code Fixed v2.1 has.
- Not in use on any mainnet pool. Naming a pool here doesn't mean its owners agreed to anything.
- Not a way to reopen a frozen pool. Firebreak lifts only its own freeze, and Blend decides which statuses it accepts.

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
