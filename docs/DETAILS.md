# Details

What the [README](../README.md) leaves out: the longer explanations, conditions and commands.

Firebreak has two parts. The [price door](DOOR.md) is for new pools and checks the prices inside each loan. The emergency stop is for pools that are already open. **This page is about the stop,** unless it says otherwise. The stop never holds back a withdrawal. The door does: in a pool with it, people in debt need it to take collateral out.

## How it works

1. **The owners hand over the status.** The status says whether a pool gives loans. `firebreak-guardian` becomes the pool's admin, or the owner of its status-only admin contract. That contract must be able to hand its role over, or have the exact code Fixed v2.1's has.
2. **They set a policy** for each asset in `firebreak-policy`. It starts in Shadow mode, which only records. Only the owners can make it Active.
3. **Anyone calls `trigger`.** The contract compares the newest price on the raw Reflector feed with the median (the middle value) of the earlier ones, and with second prices if the policy has them.
4. **New borrowing stops** if the evidence is there.
5. **Anyone calls `recover`** after a minimum hold and 6 normal prices in a row. Otherwise the owners decide. Firebreak lifts only a freeze it set.

Each incident stores a [hash of the exact prices and settings](handoff/contracts.md#evidence-hash) the contract used, so anyone can check later why the stop fired. There are no tokens, cooldowns or upgrade functions. Nobody is paid to send the trigger: the owners, or anyone else, must run [the bot](handoff/bot.md). Full rules: [SPEC.md](SPEC.md). Ways around it: [HOW-TO-BEAT-FIREBREAK.md](HOW-TO-BEAT-FIREBREAK.md).

## Fixed v2.1

**Its owners already set the status by hand.** They did it on [4 November](https://stellar.expert/explorer/public/tx/64c0d59f73b0c8fa428692347022037356cd235a6b2cee3a276a7c64009f0bbe) and [10 November 2026](https://stellar.expert/explorer/public/tx/5dd362339f74f52ecbb6415d81a072a7c4c0943127c1a8c77823559ad524bb06), with four signatures each time. Both calls set it to Active, which allows borrowing. The record doesn't show why. Each time, Blend's own rule had stopped new loans before, 4 h 9 min and 5 h 19 min earlier. That rule looks at the pool's insurance fund, not at prices. [Every status change of 15 pools](../packages/census/demand/demand-2026-12-27.md).

**Nobody there has agreed to Firebreak** or been shown to use it. This is what each step would take:

| Step | Who has to agree | What it gives |
|---|---|---|
| Watch | Nobody. We already do | A record of what the rule would have done |
| Rehearse | Four of seven | The policy in Shadow mode, and a practice hand-over there and back. No power over the pool |
| Switch on | Four of seven | Anyone can freeze the pool when the owners' rule is met |
| Take back | Four of seven | Direct control again, also in the middle of a freeze |

**The route.** The pool's admin is a contract that can set the pool's status and can't hand the pool over. That contract has an owner, a 4-of-7 multisig, and the owner can change. So the guardian contract becomes the owner, and the multisig becomes the guardian's DAO. The guardian tests run this, and the way back, on the mainnet code of both the pool and its admin contract, with mocked signatures and a stand-in backstop. The steps are in [docs/handoff/contracts.md](handoff/contracts.md#a-pool-whose-admin-is-a-status-admin-contract).

**What the owners give up.**
- They are no longer the only ones who set the status. The engine may also put the pool on ice or freeze it, and lift its own freeze.
- Their own status calls go through the guardian, with the same signatures. Tools that call the admin contract directly must change.
- They can't renounce the ownership while the guardian holds it. They would take it back first.
- The hand-over covers every pool behind that admin contract, and the guardian's DAO can't be changed. An offer to a wrong guardian can't be undone once it is accepted, which is why there is a rehearsal.

Firebreak gets no power over the pool's reserves, oracle or other settings.

**What our study of this pool found.** It was made after seeing the data, so it is not blind.
- The feed this pool reads had no bad price we could find in 13 months. Nothing shows that a live policy would have helped, which is why we recommend Shadow only.
- The gap is in the pool's own price check: it accepts one XLM step of up to 60%. A wrong price inside that limit reaches the pool in the same round in which Firebreak can first trip, so it would be a race, and a prepared attacker [often wins those](#against-a-prepared-attacker). A bigger step is refused for one round, and Firebreak can use that round.
- We made up 1,427 XLM price attacks to test this. In 1,267 a harmful price got past the pool's check at some point. Our rule was a full round ahead in 907 of those, level in 240, and too late or silent in 120. [Those are shapes we drew, not probabilities](../eval/fixed-v2.1-example.md).
- This may be getting easier. Since 22 Dec 2026 [Reflector's own node software](https://github.com/reflector-network/reflector-node/commit/cb138a3) moves a published price by at most 10% per 5-minute round. On the Stellar-DEX feed two prices of that day moved by exactly 10%: [one](https://stellar.expert/explorer/public/tx/d0129015e20c13b17c403439749febc0c4be7182e8a613a2c33a2641ef6e13b6), [two](https://stellar.expert/explorer/public/tx/36d59cee6c4af169327e44a0d7c624d0c769837ff4d9b5cdb2f9e62673f87a6c). On the feed Fixed v2.1 reads we have seen no such step, so we don't know whether the limit is on there. Where it is, our 7.5% limit should trip on the first step, some rounds before the price is harmful. We have not tested that, and Reflector can change it.
- The XLM rule we chose trips only when a required second price disagrees. It had 0 false alarms in the later 303 days, against 4 without the second price. The same idea failed for EURC, so only XLM uses it.

The full study is in [eval/fixed-v2.1-example.md](../eval/fixed-v2.1-example.md).

**Who holds the pool.** On 27 Dec 2026 one account held 99.7% of the XLM and owed 99.8% of the USDC debt. One contract had lent 46.8% of the USDC, down from 93.1% four days earlier. We don't know who they are. The [check page](https://firebreak-stellar.vercel.app/#/check/CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO) reads these shares from mainnet.

**Which level.** If a policy is ever switched on there, we suggest level 4, the stricter one. Whoever brings 75% of a pool's backstop into the withdrawal queue can lift level 2. Nobody but the owners and the engine can lift level 4. The cost is that nobody can add deposits or collateral during a freeze. Our testnet run of this route used level 4. More in [contracts.md](handoff/contracts.md#level-2-or-level-4).

**What a freeze doesn't stop.** At both levels, liquidations at a bad price and withdrawals go on.

**For people who lend in the pool.** Neither tool needs the owners, and neither stops anything.
- [Alerts](ALERTS.md) to Discord, Telegram or a webhook, from a program you run yourself. Delivery to a real Discord or Telegram is not tested yet.
- `curl "https://firebreak-stellar.vercel.app/api/verdict"` says `ok`, `would_stop` or `cannot_judge` for each asset, now. Add `?pool=C...` for another Blend v2 pool.

**The live watch.** From the repo root:

```sh
cargo run --locked --release -p firebreak-watcher -- shadow-pool   # watch mainnet, Ctrl+C to stop
cargo run --locked --release -p firebreak-watcher -- summary       # print the current counts, offline
```

The log is [eval/live-shadow-fixed-v2.1.jsonl](../eval/live-shadow-fixed-v2.1.jsonl). At the round of 24 Dec 2026, 01:10 UTC it held 68 live rounds, judged as they arrived, and 2,015 backfilled rounds, fetched and judged afterwards. Neither had a would-be freeze. So few live rounds prove nothing yet. The log grows, so run `summary` for the current counts.

## All six opened pools

From our mainnet census of 27 Dec 2026, read at ledgers 66218633 to 66218675 (15:17 to 15:20 UTC). On-Ice means no new borrows. Frozen also means no new supply. Withdraw and repay work in both. Dollar values use each pool's own price source. A seventh pool, Spectra PTs, has also left Setup. It is on ice, holds $10, and its admin is a contract we didn't analyse, so it is not in the table.

| Pool | Status | Supplied | Borrowed | Share of backstop queued for withdrawal | What Blend would accept from the admin now | Can install the stop | Why |
|---|---|---|---|---|---|---|---|
| FixedV2.1 | Active (0) | $108,251,347 | $23,912,416 | 6.99% | Active, On-Ice, Frozen | Yes | The owner of its admin contract can pass that ownership to the guardian, with 4 of 7 signatures |
| FixedV2 | On-Ice (3) | $7,949,105 | $56,446 | 5.20% | On-Ice, Frozen | No | The admin key is locked. No signer has a weight above 0, so nobody can sign |
| Orbit | Frozen (4) | $190,102 | $189 | 75.21% | Frozen only | Yes | The admin account has enough signer weight |
| YieldBloxV2 | On-Ice (3) | $114,403 | $35,219 | 42.40% | On-Ice, Frozen | Yes | Through a governor vote of about 168 h |
| Etherfuse | Frozen (4) | $13,927 | $1,212 | 53.28% | On-Ice, Frozen | Yes | The admin account has enough signer weight |
| Forex | Frozen (5) | $313, XLM only | $0, XLM only | 94.98% | Frozen only | Yes | The admin account has enough signer weight |

FixedV2.1's size is mostly one position: one account holds 99.7% of its XLM and owes 99.8% of its USDC debt. Forex's other three assets have no usable price in its own source. Enough signer weight does not show that anyone still holds the keys.

- **For the four that could install it but have borrowing off,** there is nothing to stop today. The use is that when borrowing comes back, it comes back with an emergency stop.
- **Firebreak doesn't reopen a frozen pool.** That stays with the DAO and Blend's own rules, and Firebreak never lifts a freeze it did not set. Blend would refuse Active for all of the six except FixedV2.1. The other five share the old v2 backstop, whose LP token holds only 11.4 BLND and 0.020 USDC, so none of them meets Blend's backstop minimum. Orbit and Forex are also past the 75% queue limit, above which Blend refuses On-Ice too.
- **A new pool** can hand its admin to the guardian at setup, before it opens. Or to the [price door](DOOR.md), but not to both.

The census also found five more pools: four that were never opened, and one on ice whose admin is a contract we did not analyse. The list may be incomplete, because Blend's pool factories have no list function. The full read, with every pool ID and admin, is in [packages/census/snapshots/census-2026-12-27.md](../packages/census/snapshots/census-2026-12-27.md).

## The incident, 22 Feb 2026 (UTC)

On 22 Feb 2026 a bad USTRY price let an attacker borrow about $10.87M from the YieldBlox pool on Blend. The pool's price check refused the bad price once, then accepted it when it was published a second time. New borrowing stopped 71 minutes after the last loan. Blend has a rule for that: when enough of a pool's insurance fund asks to leave, anyone can switch borrowing off. The [YieldBlox DAO Security Council](https://stellar.expert/explorer/public/account/GBCAS7XIGDRZY4BMABJMGGW7J3YTITRRV5BTEMFQE5ZZSSVWHHX2ZSS4), as stellar.expert lists that account, [asked](https://stellar.expert/explorer/public/tx/3612b6b1913c62744e6a3a9bc9fc237e01580f128229a550732de3cd31033453) at 01:35:08 UTC with four of its seven signatures, and somebody [switched it off](https://stellar.expert/explorer/public/tx/e351d036a15a91b5de3d5d2f8717a82adfffe171ce147398c1d44a56ee3e4a88) 30 seconds later. A vote by the pool's owners is slower: the governor's waiting times, read on 16 Dec 2026, add up to about 7 days.

| Time | Ledger | Event |
|---|---|---|
| 00:10:21 | 61340263 | 0.05 USTRY bought at 106.74 USDC on the Stellar DEX (previous trade 1.057) |
| 00:15:22 | 61340315 | Reflector publishes 106.74. The pool's price adapter refuses it against the previous round |
| 00:20:27 | 61340367 | Reflector publishes 106.74 again. The adapter accepts it, because it equals the previous round |
| 00:20:50 | 61340371 | Borrow 1: 14,000 USDC |
| 00:22:09 | 61340384 | Borrow 2: 1,000,196 USDC |
| 00:24:27 | 61340408 | Borrow 3: 61,249,278 XLM |
| 01:35:08 | 61341139 | The YieldBlox DAO Security Council asks to take its deposit out of the pool's insurance fund |
| 01:35:38 | 61341144 | The pool goes on ice through Blend's backstop rules, not through its admin |

Five days later the lenders were paid back from outside the pool, in 514 payments: [how February ended](WHO-NEEDS-IT.md#how-february-ended).

Sources: [stellarindex.io incident page](https://stellarindex.io/incidents/2026-02-22-yieldblox-pool-oracle-exploit/) and the transactions in `fixtures/yieldblox-2026-02`.

**Where it helps.** Blend's own price check refuses a single bad print as well as Firebreak does. The two work together when the bad price is published again (as on 22 Feb): the check refuses it for one round, and Firebreak uses that round to stop borrowing. Firebreak can also trip when the price moves in steps or a fast ramp, and when the check is switched off (YieldBlox had it off for XLM and AQUA). Then there may be no head start, and it is a race. In the replay of 22 Feb on Blend's own code, a `trigger` within 327 s of the first bad round blocks all three borrows, $10.87M.

## Results

All numbers come from `eval/`. [eval/README.md](../eval/README.md) explains each one.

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

### Against a prepared attacker

We counted races on testnet on 23 Dec 2026 (UTC): one bad price, then attacker and bot race for the next ledger, 20 rounds for each setup, on pools with no price check in front.

| Triggers | Attacks | Attacker won | 95% range | Expected by chance |
|---|---|---|---|---|
| 1, older bot | 1 | 10 of 20 | 30% to 70% | 50% |
| 1, new bot | 1 | 16 of 20 | 58% to 92% | 50% |
| 4, new bot | 1 | 3 of 20 | 5% to 36% | 12.5% |
| 4, new bot | 4 | 13 of 20 | 43% to 82% | 50% |

All 340 attacks and triggers landed in the first ledger after the price, so only the order inside that ledger decided. The new bot is not better with one trigger. More triggers help, until the attacker sends more too.

What this means for a pool:
- **Only a price check:** it holds for one round. If the second round is just as wrong, the pool pays.
- **Only Firebreak:** a slow attacker is stopped. A prepared one often wins.
- **Both:** the check buys one round, and Firebreak uses it. This needs a jump big enough for the check to refuse.
- **A price source that refuses the bad price for as long as it lasts:** there is no race. That is stronger than an emergency stop.
- **Our price door, in a new pool:** no race either, because the price is checked inside the loan ([DOOR.md](DOOR.md)).

February's case has a price check in front, with the same code and the same 10% limit. There Firebreak stopped the loan in 20 of 20 rounds. A second pool with only the check paid in 20 of 20. The trigger landed 45 to 60 s before the second bad round. Our rounds were about 60 s apart, February's about 300 s.

Rules, costs, and what we didn't test: [RACE.md](RACE.md). Every round: [eval/race.json](../eval/race.json).

**An example for Etherfuse's pool.** Example, not endorsed by Etherfuse, and made after seeing the holdout, so it is not blind. We read that pool's five reserves and its oracle from mainnet, wrote one policy per reserve with the frozen thresholds (a required reference for XLM only), and replayed them on the prices the pool really reads. The result is weak evidence. That pool does not read the Stellar-DEX feed the 22 Feb print was on: it reads Reflector's exchange feed for XLM and USDC and an issuer-run feed for CETES, USTRY and TESOURO, which showed 1.058 for USTRY that night. In ten months on those feeds there was no sudden bad print to catch. Firebreak froze once, a false alarm on TESOURO that lasted 7.33 hours, and it did not react to a TESOURO price that stayed up to 12.2% too high for 20 rounds. Without the required reference, XLM would have had 4 false alarms; with it, none. The numbers and the command are in [eval/etherfuse-example.md](../eval/etherfuse-example.md).

**Compared with Blend's own check.** On single bad prints Blend's previous-round check does as well: it refused the first bad round of all four bad prints and had no false alarms. Firebreak does not beat it there. Firebreak helps most when the bad price is published again, because the check has then bought it one round.

**Generated attacks.** 12 shapes, 3 sizes, 40 starting points on each reserve, none used to pick the numbers. Firebreak catches single spikes, double prints, long poisoning, fast ramps and fast staircases in time. "In time" means that the evidence is there no later than the harmful price. In most shapes whoever calls `trigger` still races the attacker. It misses slow ramps, 7% steps every 55 minutes (caught in about a fifth of runs) and a jump after 100 minutes of silence. The full matrix, misses included, is in eval/README.md.

A second experiment adds a reference price. It was made after seeing the holdout, so it is not blind. See the last section of eval/README.md.

**Where the rule does not fit.** With these thresholds and no reference price, 26 of 44 assets fail the fit test, 7 are borderline and 11 pass. Thin markets trip too often. The 44 do not include oUSD, a reserve of Orbit, or USDx, EURx and GBPx, reserves of Forex.

## How this compares

**[Price Guard](https://github.com/Plutoski/price-guard/tree/99f2b27)** is another entry in this event and starts from the same night in February. We read it at commit `99f2b27` and did not run it. It has a part for new pools and one for open ones.

Its **Guard Oracle** is a price feed for new pools. It asks several price sources and gives no price unless enough of them agree.
- **What it does better:** the pool's owners keep the admin role, no app has to change, and there is nothing to race. It reads three live oracle networks on testnet. Its replay of February's two large loans at full size shows $10.86M lost without it and nothing with it, each loan linked.
- **What differs:** a Blend pool can never change its feed. So a pool has it from its first day or not at all, and can't take it out again. While it gives no price, a pool can't do anything that needs one. Its own README says that this includes liquidations. With our [price door](DOOR.md) liquidations go on, also at a wrong price. The owners can take the door out with one call, and its ceiling per hour is left when every price source is false.

Its **Pool Breaker** is an emergency stop for open pools that anyone can trip.
- **What it does better:** it checks the price the pool is really using, so it also catches a broken price adapter.
- **What differs:** it becomes the pool's admin, so it can't be installed where the admin is a status-only contract, like Fixed v2.1's. Our price door has the same limit. It needs at least two price sources. Firebreak's stop can judge a feed by its own history alone, and take a second price where one exists. Firebreak's owners also keep their other Blend powers while it is installed.

**[Hatch](https://github.com/HarK-github/hatch)** gets single depositors out of a pool that shows signs of trouble. It needs nothing from the pool's owners. Firebreak stops new loans for everybody in the pool, but only where the owners install it.

**[RWA Guard](https://github.com/Khalid-000-ME/RWA-Guard)** becomes a Blend pool's admin and freezes it when the issuer of an asset freezes it or claws it back. It answers the issuer's powers, not a wrong price.

**Stellar Oracle Shield, by Sun Zu Lab.** It was awarded $120,000 in round 43 of the Stellar Community Fund (SCF #43). [Its public page](https://communityfund.stellar.org/project/stellar-oracle-shield-by-sun-zu-lab-vh0) describes "an independent, real-time oracle quality monitoring and market health assessment platform". [Its submission page](https://communityfund.stellar.org/submissions/recQ4g4OKMNXnHQX4) describes "an oracle risk monitoring and circuit-breaker infrastructure layer" that "protocols can query before accepting oracle-dependent transactions", "returning a status such as healthy, degraded, or unsafe".

[Its code](https://github.com/sunzu-lab/stellar-oracle-shield/tree/b8a2b3d479825b89ea423815d4d16ada8e730ff0) has been public since 6 July 2026. Operators chosen by an admin publish a score from 0 to 100 for each price pair, and a contract answers Healthy, Degraded or Unsafe. It is a warning light for any protocol: the protocol has to ask, and decides itself what follows.

Firebreak acts on a Blend pool itself. It uses the admin role Blend already has, or the contract that holds that role, inside limits the DAO set in advance. The pool's code does not change, and nobody publishes a score: the contract judges the prices. We have not run Oracle Shield or tested the two together.

**The Stellar Development Foundation's guidance.** Its [Stellar DeFi Security Standards and Best Practices](https://stellar.org/blog/ecosystem/stellar-defi-security-standards-and-best-practices) asks for "circuit breakers that pause sensitive functions when something looks wrong", and says: "For circuit breakers and emergency pauses: build them, test them, and know who can pull the lever." It also asks for "Clearly scoped emergency powers." and says: "Emergency actions—pausing, freezing, halting—should be narrowly defined and limited to what's needed to stop an incident".

In Firebreak anyone can pull the lever, but only when the on-chain evidence trips the DAO's policy. The engine can then set one status, 2 (On-Ice) or 4 (Frozen), and lift only its own freeze; there is no generic call and no upgrade function.

## Run it yourself

Needs Rust 1.100.1 (pinned in `rust-toolchain.toml`), Node 22.18 or newer, and for contract WASM builds stellar-cli 30.0.1.

```sh
make demo     # offline: replays the Feb 2026 YieldBlox feed through the trigger bot
make test     # contract, Rust and JS tests
make verify   # online: checks every testnet ID, transaction hash and WASM hash in deployments/testnet*.json
make eval     # offline: recomputes eval/results.json from the committed price history
make replay   # offline: recomputes eval/replay-yieldblox.json on Blend's own WASM, about 70 s
make census   # online: reads Blend's mainnet pools again and prints the result
```

Without `make` (for example on Windows), run the same commands directly:

```sh
cargo run --locked -q -p firebreak-watcher -- replay-feed                     # demo
cargo test --locked -p firebreak-core -p firebreak-guardian -p firebreak-policy -p thin-market-oracle -p firebreak-native -p firebreak-review -p firebreak-door
cargo test --locked --release -p firebreak-watcher -p firebreak-backfill -p firebreak-replay-lab
bash scripts/verify.sh                                                       # verify (Git Bash)
cargo run --locked --release -p firebreak-backfill --bin evaluate           # eval
cargo run --locked --release -p firebreak-replay-lab                        # replay
```

`bash scripts/verify.sh --offline` checks the saved transaction envelopes without the network, for use after a testnet reset.

The contract build is reproducible. With the pinned Rust and stellar-cli, building the deployed commit gives the WASM hashes listed in `deployments/testnet.json` (copies of the deployed WASMs are in `deployments/wasm/`). [A GitHub job](../.github/workflows/same-code.yml) builds them again and compares the bytes:

```sh
stellar contract build --locked --package <name> --out-dir <dir>
```

Compare the file in `<dir>` or the "Wasm Hash" line the command prints. The file left in `target/wasm32v1-none/release` is the unoptimised one and has a different hash.

## Testnet

Contract IDs, WASM hashes and every transaction are in [deployments/testnet.json](../deployments/testnet.json), with what the RPC returned for each in `deployments/evidence/`. IDs change on every fresh deploy, so read them from the file and check them with `make verify`. The price door has its own two pools, in [testnet-door.json](../deployments/testnet-door.json), and [the attack log](ATTACK-LOG.md) another two, in [testnet-attack.json](../deployments/testnet-attack.json).

The recorded scenario on the main pool, every step sent by an outsider unless it says otherwise: `trigger` at a normal price is refused; a bad price is published (106.74 after 1.057); `trigger` in Shadow records an incident and leaves the pool alone; the DAO switches the policy to Active; `trigger` puts the pool on ice (Blend status Admin_On_Ice); a 50,000 tUSDC borrow that simulated fine before the freeze now fails with Blend error 1206 (InvalidPoolStatus); a supplier withdraws and a borrower repays while frozen; an outsider's direct call to the guardian to unfreeze the pool is refused; `recover` reopens the pool after 6 normal rounds and a hold of 360 ledgers (about 30 minutes); a borrow works again. On 27 Dec 2026, 16:26 UTC, `bash scripts/verify.sh` ran 1131 checks against the network with 0 failures, the door's and the attack log's pools included. One recorded read left no transaction, so it can't be checked. The count grows as records are added.

**The ownership route.** The Fixed v2.1 route ran on testnet around midnight UTC, 23 to 24 Dec 2026, on our own pool, with the mainnet admin contract's exact code and a real 4-of-7 multisig: a rehearsal with a spare contract, three signatures refused, the hand-over with four, a stop by an outsider, recovery, the owners overruling Firebreak, and the owners taking control back. One person holds all seven test keys. The recovery there is shortened to a hold of 3 ledgers. Every step is under `status_admin` in the file; the main ones are linked in [PROOF.md](PROOF.md#the-emergency-stop-and-the-way-in-and-out).

**The bot.** `firebreak-watcher run` was pointed at the main pool and a bad price was published five times. The bot's `trigger` landed 5 s (1 ledger) after the bad price in all five runs of 23 Dec 2026 (UTC). In the run before it, on 22 Dec, the first of five took 40 s: the price was already bad before the bot started looking. These are five runs on testnet with no attacker racing it, not a guarantee. The bot in these runs was built before three later fixes, for empty accounts, dropped transactions and rent that grows. Those have not been timed on testnet. The records are in `scenario.bot`. The bot signs testnet transactions only, by design. On mainnet it runs as `firebreak-watcher shadow`, which only reads Reflector's feed and records what it would have done in `eval/live-shadow.jsonl`; it sends nothing.

**Cost.** The heaviest call is a `recover` on a pool with the maximum of 8 Active policies, each with its own feed and four references. Measured on the built WASMs: 57M instructions, 118 ledger entries and 26 MB of memory. Mainnet allows 400M, 400 and 40 MiB per transaction (read on 22 Dec 2026). `trigger` used 11M instructions and 30 entries. The test is `the_costliest_calls_fit_in_a_transaction`, run with `FIREBREAK_WASM_DIR=deployments/wasm`.

**The sandbox: try it yourself.** A second pool, with its own guardian, policy engine and test feed, runs the same Blend pool WASM with the policy already Active. A visitor needs only a testnet wallet funded by friendbot: no trustline and no key of ours. They can write a normal or a bad price history to the test feed, supply 100 XLM as collateral, see that a 5,000 sUSD borrow would go through at the bad price (simulated, not sent), call `trigger` to freeze the pool, watch the same borrow be refused with error 1206, write normal prices again, call `recover` and borrow. A recorded visitor run is in `sandbox.walkthrough`, and the step-by-step calls are in [docs/handoff/chain-tools.md](handoff/chain-tools.md). Two differences from the main pool: the recovery hold is 3 ledgers instead of 360, and the pool and feed are shared, so people using it at the same time see each other's prices and freezes. If you find it frozen or at a bad price, write a normal history and recover.

**Stale prices.** Blend treats a test feed price older than 24 hours as stale, and borrows then fail with error 1210. `bash scripts/scenario-testnet.sh price` publishes fresh normal prices on all four test feeds and then simulates one loan on every pool. It needs no key. [A GitHub job](../.github/workflows/test-pools.yml) does the same, and until 12 January 2027 the jobs of [the attack log](ATTACK-LOG.md) start it. On the main feed only the deployer can write a bad price; since 27 December 2026 anyone can write its normal one ([transaction](https://stellar.expert/explorer/testnet/tx/e090b2b8dfdf0def5a1bb4ac76dfc31a4f5d870086d4924140cc1d3b6cc2e2b9)). The sandbox and the twins do not depend on the job, because anyone can write their prices; 10 minutes after the last write, `trigger` there refuses the price as stale until someone writes again.

What it runs on:
- Our own deployment of Blend v2 on testnet, using the mainnet Blend pool WASM.
- A test price feed we write ourselves, labelled as such. Its prices are invented.
- The DAO is a plain account, not a governor.

## Layout

| Folder | What |
|---|---|
| `contracts/firebreak-core` | The pure decision rule, shared by contract, bot, evaluation and replay |
| `contracts/firebreak-door` | The price door, for new pools ([DOOR.md](DOOR.md)) |
| `contracts/firebreak-guardian` | The stop: the pool's admin |
| `contracts/firebreak-policy` | The policy engine: `trigger`, `recover`, `resolve`. The door asks it about each price |
| `contracts/fixtures/` | The test price feed, and a receiver for flash loans that the attacks use |
| `crates/watcher` | The trigger bot (`firebreak-watcher`) |
| `crates/backfill`, `crates/replay-lab` | Evaluation and replay |
| `packages/web` | The dashboard |
| `packages/sdk`, `packages/census`, `scripts/` | Chain tools, mainnet census, deploy and verify, the attack log |
| `examples/` | An app that borrows through the price door, with Blend's own toolkit |
| `experiments/` | [Earlier ideas](../experiments): tested, not deployed, and not part of the lock |
