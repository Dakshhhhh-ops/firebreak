# Judge guide

For the new Risk dashboard and local Blend adapter, see the [presentation walkthrough](docs/PRESENTATION.md). The public testnet proofs below cover the earlier guardian.

Firebreak lets anyone stop new borrowing on a Blend pool when a price looks wrong, under rules the pool's owners set in advance.

It works together with the pool's own price check. That check refuses a big jump for one round, and Firebreak uses the round to stop borrowing. On its own it often loses to a prepared attacker: 26 of 40 counted races with one trigger against one attack. [All results](docs/RACE.md), and [every way we know to beat it](docs/HOW-TO-BEAT-FIREBREAK.md).

It is testnet only and unaudited. We staged the prices. No pool owner has agreed to use it. [What is real, a stand-in or missing](README.md#what-is-real-what-is-a-stand-in-what-is-missing).

## Three minutes

You need a browser. No wallet and no install.

**1. Attack a pool and stop it (about 1 minute).**
- **Do:** open https://firebreak-stellar.vercel.app/#/live and press "Use a throwaway test key and run every step".
- **See:** the steps run in order. A fake price makes a 5,000 sUSD loan possible. The page triggers the stop. The same loan is then sent and refused. At the end it says "All steps ran", with a link to each transaction.
- **Proves:** someone with no special rights can stop borrowing, and can reopen the pool once the price is normal. The page sends the stop before the loan, so it doesn't show who would win a race.
- **If it stops halfway:** another visitor may be using the same pool. Press the button again, or go to step 2.

**2. Recheck our claims yourself (30 seconds).**
- **Do:** open https://firebreak-stellar.vercel.app/#/proof and press "Check all 13 claims now".
- **See:** "13 passed, 0 failed", with links to each transaction. "Couldn't check" means a public server didn't answer. It is not a pass.
- **Proves:** the public record says what we say. Your browser asks Stellar's servers directly, not us. The recorded transactions are also in [docs/PROOF.md](docs/PROOF.md).

**3. Check the real pool (30 seconds).**
- **Do:** open [Fixed v2.1 on the check page](https://firebreak-stellar.vercel.app/#/check/CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO). It reads mainnet for 10 to 20 seconds.
- **See:** "This pool could install the brake", 4 signatures from 7 keys, and whether borrowing is on now.
- **Proves:** the largest opened Blend pool in our census could use this without changing its code. It doesn't prove its owners want to. The size is mostly one position: one account holds 99.7% of the XLM and owes 99.6% of the USDC debt.

**4. See the owners set the status by hand (20 seconds).**
- **Do:** open the pool's mainnet transactions of [4 November](https://stellar.expert/explorer/public/tx/64c0d59f73b0c8fa428692347022037356cd235a6b2cee3a276a7c64009f0bbe) and [10 November 2026](https://stellar.expert/explorer/public/tx/5dd362339f74f52ecbb6415d81a072a7c4c0943127c1a8c77823559ad524bb06).
- **See:** a `set_status` call with four signatures in each.
- **Proves:** these owners do use the control that Firebreak automates. Both calls set the pool to Active, which allows borrowing. The record doesn't show why, or what the status was before.

**5. See the same attack on two pools, then move the slider (40 seconds).**
- **Do:** open https://firebreak-stellar.vercel.app/#/replay and press "Play February's attack on both pools". Then scroll to the slider, choose "the first bad price" and drag.
- **See:** the pool without Firebreak pays three loans, the pool with it refuses them. It is a recorded run. On the slider, all three February loans are blocked up to 327 s, $10.87M. From 545 s, none are.
- **Proves:** how much time there was in February. The pool's own check refused the first bad price, and that bought most of it. This is a reconstruction on Blend's own code. A prepared attacker is much faster, and we [counted those races](docs/RACE.md) too.

## Ten minutes

You need Git, Node 22.18 or newer, and [rustup](https://rustup.rs). rustup installs the right Rust version by itself. On Windows, Rust also needs Microsoft's C++ build tools.

The commands are the same on Linux, macOS and Windows. On Windows use Git Bash. You don't need `make`.

```sh
git clone https://github.com/Dakshhhhh-ops/firebreak
cd firebreak
```

The first Rust command has to compile, and that takes most of the time. If you are in a hurry, start B in a second terminal while A runs.

**A. Check our testnet deployment against the network.** The races have [their own check](docs/RACE.md). Needs only Node.

```sh
bash scripts/verify.sh
```

- **See:** one `ok` line per check, then `776 ok, 0 failed, 1 recorded but not checked`. That one is a read made during the hand-over that left no transaction to look up. The number grows when we add records.
- **Time:** 28 s on our Windows laptop, plus a package install the first time.
- **Offline:** `bash scripts/verify.sh --offline` checks the saved copies in about 4 s.

**B. Run the contract tests.** They run on Blend's real pool code from mainnet.

```sh
cargo test --locked -p firebreak-core -p firebreak-guardian -p firebreak-policy -p thin-market-oracle
```

- **See:** a `test result: ok` line for each of the four packages, with `0 failed`. Together they have more than 100 tests.
- **Time:** 1 min 45 s from nothing on a GitHub Linux runner. A laptop can take several minutes.

**C. Run the February prices through the bot.** Offline.

```sh
cargo run --locked -q -p firebreak-watcher -- replay-feed
```

- **See:** `00:15:22 UTC, ledger 61340315: the bot calls trigger`, then the three real loans 328, 407 and 545 s later.
- **Time:** 2 s once built.

**D. Read our live watch of Fixed v2.1.** Offline. It reads the log in the repository.

```sh
cargo run --locked -q -p firebreak-watcher -- summary
```

- **See:** JSON with `live` and `backfilled` counted apart, and `would_be_freezes` for each asset. At the round of 24 Dec 2026, 01:10 UTC: 68 live, 2,015 backfilled, no would-be freeze. The log grows with each push.
- **Time:** under 1 s once built.

**E. Recompute the February replay.** Offline, and optional. It needs a second, optimised build.

```sh
cargo run --locked --release -p firebreak-replay-lab > /tmp/replay.json
cmp /tmp/replay.json eval/replay-yieldblox.json && echo same
```

- **See:** `same`. The file holds the result for every response time.
- **Time:** about 70 s after the build.

**F. Judge ten days of real loans again.** Offline. Needs only Node.

```sh
node eval/real-loans/recompute.ts
```

- **See:** `912 real loans: 0 would have been refused, 38 couldn't be judged.` Then the counts for each pool.
- **Proves:** on three mainnet pools the rule would have refused none of the loans from 17 to 27 December 2026. Those were quiet days, so it says nothing about attacks. [How it was done](eval/real-loans/README.md). None of these pools uses Firebreak.
- **Time:** about 1 s.

## The four criteria

**Working product**
- [The test pool you can attack](https://firebreak-stellar.vercel.app/#/live)
- [13 claims rechecked in your browser](https://firebreak-stellar.vercel.app/#/proof), and [the linked transactions](docs/PROOF.md)
- [How the bot behaves](docs/handoff/bot.md), and [how it does against a prepared attacker](docs/RACE.md), losses included

**Innovation**
- [The route for a pool whose admin can only set the status](docs/handoff/contracts.md#a-pool-whose-admin-is-a-status-admin-contract)
- [The rule tested on ten months of prices](eval/README.md), with false alarms and misses counted
- [How this differs](docs/DETAILS.md#how-this-compares) from other tools, and what they do better

**Market fit**
- [Fixed v2.1: who would sign, what they get and what they give up](docs/DETAILS.md#fixed-v21)
- [Who else sees the need](README.md#freezing-a-pool-is-still-done-by-hand). None of them asked for Firebreak or endorses it
- [Our study of Fixed v2.1](eval/fixed-v2.1-example.md), which recommends Shadow only
- Useful without the owners: [alerts](docs/ALERTS.md) and [/api/verdict](https://firebreak-stellar.vercel.app/api/verdict). They warn and stop nothing

**Code quality**
- [Guardian tests](contracts/firebreak-guardian/src/test.rs) and [policy tests](contracts/firebreak-policy/src/test.rs), on Blend's real pool code
- [SECURITY.md](SECURITY.md): what our reviews found, and what is still open
- [CLAIMS.md](CLAIMS.md): every claim with its file and command
