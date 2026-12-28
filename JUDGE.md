# Judge guide

Firebreak checks the price before a lending pool pays out a loan. It runs on Stellar's test network, nobody outside has audited it, and no pool uses it. A pool can have one of its two parts: the **price door**, a lock on new loans, or the **emergency stop**. The door is for whoever opens the next pool on Blend. Where the owners of an open pool can only set its status, [a small contract goes in between](docs/DOOR.md#a-pool-whose-admin-can-only-set-the-status), and the door then stops less.

## Three minutes in your browser

No wallet and no install. Everybody shares the same test pools, so a page may wait for its turn. On 28 December, 01:31 UTC, we sent [ten simulated visitors](docs/TEN-VISITORS.md) to this site at the same moment, and each got a true result at the first press. They are browser programs that we run on Linux, not real phones. If a step still stops halfway, press the button again.

| | Do this | What you see | What it shows |
|---|---|---|---|
| 1 | Open [the door page](https://firebreak-stellar.vercel.app/#/door) and press "Try to rob both pools". A minute | The pool with Firebreak pays your honest loan of $10. Then you write a false price that both pools read, and ask each for $1,000. The pool without Firebreak pays, the other one refuses | The price is checked inside the loan. No bot runs, and nobody sends a stop |
| 2 | Open [the live page](https://firebreak-stellar.vercel.app/#/live) and press "Use a throwaway test key and run every step". A minute | A fake price makes a loan of 5,000 sUSD possible. The page sends the stop, and the same loan is refused | Somebody with no special rights can stop new loans. The stop goes out before the loan here, so this is no race |
| 3 | Open [the proof page](https://firebreak-stellar.vercel.app/#/proof) and press "Check all 13 claims now". Half a minute | "13 passed, 0 failed", each with its transactions | Your browser asks Stellar's servers, not us |
| 4 | Open [Fixed v2.1](https://firebreak-stellar.vercel.app/#/check/CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO), a real pool. 10 to 20 seconds | "Our lock fits this pool, with a small contract in between", and beside it what the lock would not check there. Further down: the pool could install the emergency stop instead, with 4 of 7 signatures | "Fits" is about the code and the rights on the network. Its owners have not agreed to anything |

The pools, the prices and the money in the first three rows are ours. If no page loads, [this picture](docs/img/dry-run.gif) of the emergency stop works offline.

**Where it loses.** With both of its price sources false, the door paid $9,857 for collateral worth $162. Against a prepared attacker the stop lost 26 of 40 races. [What the door can't do](README.md#what-it-cant-do) · [Every way we know to beat both](docs/HOW-TO-BEAT-FIREBREAK.md)

## Two more minutes

**How much time there was in February.** Open [the replay](https://firebreak-stellar.vercel.app/#/replay), scroll down to the slider, choose "the first bad price" and drag. A stop within 327 seconds blocks all three loans, $10.87M. From 545 seconds on it blocks none. This is a reconstruction on Blend's own code. A prepared attacker is much faster: [we counted those races](docs/RACE.md).

**Who stopped the loans that night.** An account that stellar.expert lists as the YieldBlox DAO Security Council [asked for its deposit back](https://stellar.expert/explorer/public/tx/3612b6b1913c62744e6a3a9bc9fc237e01580f128229a550732de3cd31033453) from the pool's insurance fund, with four signatures. With so much of the fund waiting to leave, Blend's own rule lets anyone stop new loans, and another account [did](https://stellar.expert/explorer/public/tx/e351d036a15a91b5de3d5d2f8717a82adfffe171ce147398c1d44a56ee3e4a88), 71 minutes after the last loan. The same council switched new loans at Fixed v2.1 on again, on [4 November](https://stellar.expert/explorer/public/tx/64c0d59f73b0c8fa428692347022037356cd235a6b2cee3a276a7c64009f0bbe) and [10 November 2026](https://stellar.expert/explorer/public/tx/5dd362339f74f52ecbb6415d81a072a7c4c0943127c1a8c77823559ad524bb06). Four of its signatures would install the emergency stop there.

**The lock on a pool that is already open.** We built a test pool like Fixed v2.1, whose owners can only set its status, with 4 of 7 signatures. One loan at one false price was [paid](https://stellar.expert/explorer/testnet/tx/504af984c75031c4c14d72e39d3a8293efce2c29a3cf12e5ea8511d9bf8e768c) before the lock came and [refused](https://stellar.expert/explorer/testnet/tx/1791bd7f0f501c130f033a604614318c6ecae0327e7e8f34f36abd0f292774de) after. What it can't stop there: somebody already in debt [took collateral out](https://stellar.expert/explorer/testnet/tx/22afc3a18155221133a864e61d705b907412e2a27cdd862a523af6aab3554588) at that false price. We repeated all of it on a copy of BLNT Fixed's published code. [How it works, and every limit](docs/DOOR.md#a-pool-whose-admin-can-only-set-the-status).

## In a terminal

You need Git and Node 22.18 or newer, on Windows also Git Bash. No key, and no wallet of yours. For the Rust commands you need [rustup](https://rustup.rs), and the first one has to compile.

```sh
git clone https://github.com/Dakshhhhh-ops/firebreak && cd firebreak
npm ci --prefix packages/sdk
```

| | Command | What you see | Time |
|---|---|---|---|
| A | `bash scripts/verify.sh` | Our records against the network: `1643 ok, 0 failed, 1 recorded but not checked` | About a minute |
| B | `bash scripts/try-door.sh` | Five attacks on two equal pools, from new wallets, with every answer linked | 75 s |
| C | `node scripts/new-pool.ts`, then `node scripts/new-pool.ts attack` | A Blend pool of your own with the door, in 36 transactions, and five attacks on it. [One page](docs/NEW-POOL.md) says what an owner has to decide | About 4 minutes, then 75 s |
| D | `node scripts/attack-log.ts count`, then `node scripts/attack-log.ts check` | Every round of [the attack log](https://github.com/Dakshhhhh-ops/firebreak/tree/attack-log) counted again, then the last three compared with the network | 15 s |
| E | `cd examples && npm ci && node borrow-through-the-door.ts` | Blend's own toolkit borrows at both pools. This script changes in two lines. Blend's own web app needs [120 lines in 5 files](examples/blend-ui/README.md) | 100 s, plus the install |
| F | `node eval/real-loans/recompute.ts` | `912 real loans: the price check would have passed 874. The other 38 it could not judge, and the lock would refuse those.` 760 of the 912 were repaid in the same transaction. [How it was done](eval/real-loans/README.md) | 1 s |
| G | `cargo test --locked -p firebreak-door` | The door's tests, on Blend's pool code from the main network. [What we tried](docs/DOOR-ATTACKS.md) | 2 to 3 minutes on GitHub's machines, once built |
| H | `cargo test --locked -p firebreak-core -p firebreak-guardian -p firebreak-policy -p thin-market-oracle` | The same for the emergency stop | 2 minutes there, with the build |
| I | `cargo run --locked -q -p firebreak-watcher -- replay-feed` | February's prices through the bot. It calls the stop 328 seconds before the first of the three loans | 2 s once built |
| J | `cargo run --locked -q -p firebreak-watcher -- summary` | Our watch of Fixed v2.1. No alarm, but most of it was read back later. Of the 3,105 rounds until 27 December 2026, 14:20 UTC, we saw 93 live | 1 s once built |

F, I and J work offline.

## The four criteria

**Working product.** The steps in your browser, commands A to C, and [an attack about every five minutes](docs/ATTACK-LOG.md) whose result is public, whoever wins.

**Innovation.** Blend's own setting becomes a lock, so check and loan are one transaction and the pool's code stays as it is: [how the door works](docs/DOOR.md). [How others solve it](docs/DETAILS.md#how-this-compares), and what they do better.

**Market fit.** [Who needs it](docs/WHO-NEEDS-IT.md), pool by pool. Nobody has asked for it. Since 2020 wrong prices took $582.7 million from 57 lending protocols, and $216.2 million came back. In hindsight [our rule](eval/attacks-elsewhere/README.md) refuses 16 of the 20 largest cases if each price had been stored every five minutes, and we didn't measure its false alarms there. The lock is first for the next pool on Blend, which can open with all of it. Then for the two that lend today, with 88.1% of the money in all 15: there it fits with a small contract in between, for new loans. 99.5% of that money is in Fixed v2.1, where one account holds 99.7% of the XLM and owes 99.8% of the USDC debt. On [copies of both](docs/REHEARSAL.md), on a test machine, we repeated 842 real loans with the lock in. 742 were repaid in the same transaction. Of the 100 that stayed open, the hourly ceiling of 5% refused six, five of 21 at BLNT Fixed. The other 836 ended as in reality. All signatures were simulated, and neither team had a part in it. [What it costs](eval/lock-bill.md), and why we still tell the owners of Fixed v2.1 to wait for an audit. `node eval/real-loans/live.ts` puts the last day's new loans there through the lock's price rule, with no key and nothing to install.

**Code quality.** [The door](contracts/firebreak-door/src/lib.rs), [the switch](contracts/firebreak-switch/src/lib.rs) between it and an open pool, their [tests](contracts/firebreak-door/src/test) and [the mistakes we planted](docs/MUTANTS.md) to test the tests. GitHub [builds the contracts](docs/OUTSIDE-CHECKS.md#check-that-the-contracts-were-built-from-this-code) and signs them. [Open risks](SECURITY.md). [Every claim with its source](CLAIMS.md).
