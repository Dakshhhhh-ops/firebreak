# Judge guide

Firebreak checks the price before a lending pool pays out a loan. It has two parts, and a pool can have one of them.

The **price door** is a lock on the pool. It keeps one of Blend's own settings at a number that makes the pool refuse every loan, and lowers it for one loan at a time, after checking the prices, inside the borrower's own transaction. There is nothing to race, and no bot has to run. In [our recorded run](docs/PROOF.md#the-price-door) of February's three loans, the pool without it paid all three, $10,871 in test money, and the pool with it paid none. **It can lose too:** with both of its price sources false, it paid $9,857 against collateral worth $162. It needs the pool's full admin role, so it suits new pools. [How it works, and what it can't do](docs/DOOR.md).

The **emergency stop** is for pools that are already open. When a price looks wrong, anyone can stop new loans, under rules the pool's owners set in advance. It is a race: a prepared attacker won 26 of 40 counted rounds with one trigger against one attack. Behind a price check like the one YieldBlox had, the stop won 20 of 20. [All results](docs/RACE.md).

Both run on the test network only, and nobody outside has audited them. We staged the prices. No pool uses Firebreak, and no pool owner has agreed to. [What is real, a stand-in or missing](README.md#what-is-real-what-is-a-stand-in-what-is-missing). [Every way we know to beat it](docs/HOW-TO-BEAT-FIREBREAK.md).

## Three minutes

You need a browser. No wallet and no install.

**1. Try to rob the pool yourself (about 1 minute).**
- **Do:** open https://firebreak-stellar.vercel.app/#/door and press "Try to rob both pools". While it runs, scroll down to "The attack log".
- **See:** the pool with Firebreak pays your honest loan of $10. Then you write a false price that both pools read, and ask each pool for a loan of $1,000. The pool without Firebreak pays. The pool with it refuses. Each answer links to its transaction. The log counts how often a program has tried the same in five ways, and what it got.
- **Proves:** the price is checked inside the loan. No bot runs, and nobody sends a stop. The pools and the prices are ours.
- **If it stops halfway:** press "Try again", or look at the recorded loans further down the page. Another visitor may be using the same pools.

**2. Stop a pool that is already open (about 1 minute).**
- **Do:** open https://firebreak-stellar.vercel.app/#/live and press "Use a throwaway test key and run every step".
- **See:** a fake price makes a 5,000 sUSD loan possible. The page triggers the stop, and the same loan is refused. At the end it says "All steps ran", with a link to each transaction.
- **Proves:** someone with no special rights can stop borrowing, and can reopen the pool once the price is normal. The page sends the stop before the loan, so it doesn't show who would win a race.
- **If it stops halfway:** press the button again, or go on.

**3. Recheck our claims yourself (30 seconds).**
- **Do:** open https://firebreak-stellar.vercel.app/#/proof and press "Check all 13 claims now".
- **See:** "13 passed, 0 failed", with links to each transaction. "Couldn't check" means a public server didn't answer. It is not a pass.
- **Proves:** the public record says what we say. Your browser asks Stellar's servers directly, not us. The recorded transactions are also in [docs/PROOF.md](docs/PROOF.md).

**4. Check the real pool (30 seconds).**
- **Do:** open [Fixed v2.1 on the check page](https://firebreak-stellar.vercel.app/#/check/CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO). It reads mainnet for 10 to 20 seconds.
- **See:** "This pool could install the emergency stop", 4 signatures from 7 keys, and whether borrowing is on now.
- **Proves:** the largest opened Blend pool in our census could use the emergency stop without changing its code. It can't use the door, because its admin contract can only set the pool's status. Nothing here shows that its owners want either. The size is mostly one position: one account holds 99.7% of the XLM and owes 99.8% of the USDC debt.

## If a page doesn't load

Open the [six-step dry run](https://firebreak-stellar.vercel.app/#/overview/dry-run) or the [offline GIF](docs/img/dry-run.gif). Compare **Borrow** with **Exit**. A staged 50,000 tUSDC loan failed while a supplier withdrew 1,000 tUSDC. This is the emergency stop on a separate test pool. The walkthrough sends no transactions.

[Presentation and receipts](docs/PRESENTATION.md) · [Engineering decisions](README.md#the-decisions-behind-the-design) · [Road ahead](README.md#road-ahead)

## Two more minutes

**5. Move the slider: how much time there was in February (30 seconds).**
- **Do:** open https://firebreak-stellar.vercel.app/#/replay, scroll to the slider, choose "the first bad price" and drag.
- **See:** with a stop within 327 s, all three February loans are blocked, $10.87M. From 545 s, none are.
- **Proves:** the pool's own check refused the first bad price, and that bought most of the time. This is a reconstruction on Blend's own code. A prepared attacker is much faster, and we [counted those races](docs/RACE.md) too.

**6. See owners set the status by hand (20 seconds).**
- **Do:** open Fixed v2.1's mainnet transactions of [4 November](https://stellar.expert/explorer/public/tx/64c0d59f73b0c8fa428692347022037356cd235a6b2cee3a276a7c64009f0bbe) and [10 November 2026](https://stellar.expert/explorer/public/tx/5dd362339f74f52ecbb6415d81a072a7c4c0943127c1a8c77823559ad524bb06).
- **See:** a `set_status` call with four signatures in each.
- **Proves:** these owners do use the control that the stop automates. Both calls allowed borrowing again. The record doesn't show why. Blend's own rule had stopped new loans 4 h 9 min and 5 h 19 min earlier ([full history](packages/census/demand/demand-2026-12-27.md)).

## Ten minutes

You need Git, Node 22.18 or newer, and [rustup](https://rustup.rs). rustup installs the right Rust version by itself. On Windows, Rust also needs Microsoft's C++ build tools.

The commands are the same on Linux, macOS and Windows. On Windows use Git Bash. You don't need `make`.

```sh
git clone https://github.com/Dakshhhhh-ops/firebreak
cd firebreak
```

The first Rust command has to compile, and that takes most of the time. If you are in a hurry, start B in a second terminal while A runs.

**A. Check our testnet records against the network,** the door's and the stop's. The races have [their own check](docs/RACE.md). Needs only Node.

```sh
bash scripts/verify.sh
```

- **See:** one `ok` line per check, then `1152 ok, 0 failed, 1 recorded but not checked`. That one is a read made during the hand-over that left no transaction to look up. The number grows when we add records.
- **Time:** 28 s on our Windows laptop, plus a package install the first time.
- **Offline:** `bash scripts/verify.sh --offline` checks the saved copies in about 4 s.

**B. Run the contract tests.** They run on Blend's real pool code from mainnet. The first command is the price door, the second one the emergency stop.

```sh
cargo test --locked -p firebreak-door
cargo test --locked -p firebreak-core -p firebreak-guardian -p firebreak-policy -p thin-market-oracle
```

- **See:** a `test result: ok` line for each package, with `0 failed`. Together they have about 200 tests. One of the door's makes random calls in random order. [What we tried against the door](docs/DOOR-ATTACKS.md) lists the attacks.
- **Time:** after the build, the door's tests took about 3 minutes on a GitHub Linux runner. The second command took 1 min 45 s there, from nothing.

**C. Count the attack log again.** Needs only Node.

```sh
npm ci --prefix packages/sdk
node scripts/attack-log.ts count
```

- **See:** how many attacks were paid on the pool without the door, straight at the pool with it, and through it, and how many honest loans went through. It reads every line of the branch [`attack-log`](https://github.com/Dakshhhhh-ops/firebreak/tree/attack-log). [How the log works](docs/ATTACK-LOG.md).
- **You don't have to believe those lines.** `node scripts/attack-log.ts check` asks the public test network about the last three rounds: who sent each attack, what it was answered, and which tokens moved. It also looks for payments that the log leaves out. It took 12 seconds here.
- **Your own round:** `bash scripts/try-door.sh` attacks two test pools in five ways, with new wallets and no key. It takes about a minute.

**D. Run the February prices through the bot.** Offline.

```sh
cargo run --locked -q -p firebreak-watcher -- replay-feed
```

- **See:** `00:15:22 UTC, ledger 61340315: the bot calls trigger`, then the three real loans 328, 407 and 545 s later.
- **Time:** 2 s once built.

**E. Read our live watch of Fixed v2.1.** Offline. It reads the log in the repository.

```sh
cargo run --locked -q -p firebreak-watcher -- summary
```

- **See:** JSON with `live` and `backfilled` counted apart, and `would_be_freezes` for each asset. At the round of 24 Dec 2026, 01:10 UTC: 68 live, 2,015 backfilled, no would-be freeze. The log grows with each push.
- **Time:** under 1 s once built.

**F. Recompute the February replay.** Offline, and optional. It needs a second, optimised build.

```sh
cargo run --locked --release -p firebreak-replay-lab > /tmp/replay.json
cmp /tmp/replay.json eval/replay-yieldblox.json && echo same
```

- **See:** `same`. The file holds the result for every response time.
- **Time:** about 70 s after the build.

**G. Judge ten days of real loans again.** Offline. Needs only Node.

```sh
node eval/real-loans/recompute.ts
```

- **See:** `912 real loans: 0 would have been refused, 38 couldn't be judged.` Then the counts for each pool.
- **Proves:** on three mainnet pools the rule would have refused none of the loans from 17 to 27 December 2026. Those were quiet days, so it says nothing about attacks. [How it was done](eval/real-loans/README.md). None of these pools uses Firebreak.
- **Time:** about 1 s.

**H. Borrow through the door the way an app would,** with Blend's own toolkit. Needs only Node. It makes a new test wallet.

```sh
cd examples && npm ci && node borrow-through-the-door.ts
```

- **See:** both pools pay a loan of 10. At a false price the pool without the door pays 1,000 more, and the door answers `REFUSED, nothing was lent` with the reason. Each line links to its transaction.
- **Proves:** an app that uses Blend's toolkit needs two changed lines and one new answer. [What changes](docs/DOOR.md#for-an-app).
- **Time:** about 90 s, plus the package install.

**I. Open a Blend pool of your own with the door.** Needs only Node. It makes its own test wallets.

```sh
npm ci --prefix packages/sdk && node scripts/new-pool.ts
```

- **See:** 36 transactions, from the first wallet to a pool that pays a loan through the door, each with its link. Then `node scripts/new-pool.ts attack` attacks that pool in five ways.
- **Proves:** a new pool can start with the door from its first day, with Blend's own code. The money and the prices are test ones.
- **Time:** about 4 minutes, and 80 s for the attack. `node scripts/new-pool.ts --plan` lists the calls for the main network and sends nothing.

## The four criteria

**Working product**
- [Two pools you can rob](https://firebreak-stellar.vercel.app/#/door), one with the price door, and [a pool you can stop](https://firebreak-stellar.vercel.app/#/live)
- [The attack log](https://github.com/Dakshhhhh-ops/firebreak/tree/attack-log): a program attacks two more pools about every five minutes, and every result is public, whoever wins
- [13 claims rechecked in your browser](https://firebreak-stellar.vercel.app/#/proof), and [the linked transactions](docs/PROOF.md)
- [How the bot behaves](docs/handoff/bot.md), and [how it does against a prepared attacker](docs/RACE.md), losses included

**Innovation**
- [The price door](docs/DOOR.md): the check and the loan are one transaction, on Blend's pool code as it is. It uses a setting that every Blend v2 pool has
- [The route for a pool whose admin can only set the status](docs/handoff/contracts.md#a-pool-whose-admin-is-a-status-admin-contract)
- [The rule tested on ten months of prices](eval/README.md), with false alarms and misses counted
- [How this differs](docs/DETAILS.md#how-this-compares) from other tools, and what they do better

**Market fit**
- [New pools, for the door](docs/WHO-NEEDS-IT.md#on-the-main-network-today): 10 of the 15 opened pools we found on Blend and its forks opened in 2026. 8 of these run a fork's own code, and we haven't tried the door on it
- [What an app has to change](docs/DOOR.md#for-an-app) to borrow through the door: two lines and one new answer, shown with Blend's own toolkit
- [Fixed v2.1, for the stop: who would sign, what they get and what they give up](docs/DETAILS.md#fixed-v21)
- [Who else sees the need](docs/WHO-NEEDS-IT.md#freezing-a-pool-is-still-done-by-hand): two teams that want to build Blend's next version argue in public about the same controls. None of them asked for Firebreak or endorses it
- [Our study of Fixed v2.1](eval/fixed-v2.1-example.md), which recommends Shadow only
- Useful without the owners: [alerts](docs/ALERTS.md) and [/api/verdict](https://firebreak-stellar.vercel.app/api/verdict). They warn and stop nothing

**Code quality**
- [Door tests](contracts/firebreak-door/src/test), [guardian tests](contracts/firebreak-guardian/src/test.rs) and [policy tests](contracts/firebreak-policy/src/test.rs), on Blend's real pool code
- [GitHub builds our four deployed contracts from the source](https://github.com/Dakshhhhh-ops/firebreak/actions/workflows/same-code.yml), checks that it gets the same bytes, and signs the result. [Check the signature yourself](docs/OUTSIDE-CHECKS.md#check-that-the-contracts-were-built-from-this-code)
- [What five tools made by other people found](docs/OUTSIDE-CHECKS.md), with our answer to every finding. They are no audit
- [Our own attacks on the door](docs/DOOR-ATTACKS.md). Three worked against earlier versions, and we fixed what they used
- [SECURITY.md](SECURITY.md): what our reviews found, and what is still open
- [CLAIMS.md](CLAIMS.md): every claim with its file and command
