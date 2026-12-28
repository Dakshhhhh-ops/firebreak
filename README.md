<!-- headline:start. The title says only what has run and is recorded. -->
# Firebreak: a lock for Blend pools that checks the price inside each loan
<!-- headline:end -->

In February 2026 one price was wrong, and a lending pool on Stellar paid out about $10.87M against it. Firebreak is a lock that checks the price before such a pool pays.

An open Blend pool has [no place to add an outside check](https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/submit.rs) to its loans. Firebreak makes one out of a setting that the pool already has. Blend's code stays unchanged.

**Test network only, unaudited, used by no pool.**

<!-- film: this line becomes "Watch the film" with its link and its length, 2:16. Then "At 0:20 one pool pays and the one with our lock refuses", linked to second 20 -->
[![Try to rob the pool yourself](docs/img/button.svg)](https://firebreak-stellar.vercel.app/#/door)

[Judge guide](JUDGE.md) · [How to beat it](docs/HOW-TO-BEAT-FIREBREAK.md)

## One false price, two equal pools

<!-- attack:start (scripts/proof-table.ts) -->
<picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/img/attack-still.svg"><img src="docs/img/attack.svg" width="700" alt="The same false price hits two equal lending pools. The one without Firebreak pays the attacker $10,871 in 3 loans, and the one with it pays $0."></picture>

The picture is [February's loans](docs/PROOF.md#the-price-door) again, made small and with test money. A second attack can be checked on the network itself. At a false price, somebody in debt asks each pool for 150 XLM of the collateral back:

- Without the lock, [150 XLM left the pool](https://stellar.expert/explorer/testnet/tx/d2ffbb8648e9aee213a79b497207b9158e1deb7d4441029e7ab1ea3d7d1e3e7f).
- With the lock, [the transaction failed](https://stellar.expert/explorer/testnet/tx/6f556037da728ce007a51d72c52773219b66f9b67709472d73e41c8177ea5dcd).

That one went straight at the pool, where every such request fails. The only way in is the lock, and it [refused the same request](https://stellar.expert/explorer/testnet/tx/fefcc33679e9be5378f3b12c7b7edd9d9a0d03a8d1b8da0875e92273fcb53e23) because of the price. The explorer calls that one "successful", because the lock answered instead of failing.
<!-- attack:end -->

## Who it is for

People who lend through Blend. In February somebody from [outside the pool](docs/WHO-NEEDS-IT.md#how-february-ended) made up the losses of 430 accounts. No pool can count on that. Nobody has asked for Firebreak yet.

## How it works

The lock keeps the pool closed with that setting. It [opens the pool for one loan at a time](docs/DOOR.md#how-it-works), after two price sources agree. Check and loan are one transaction, so no bot has to be faster than the attacker. The owners also set a ceiling: how much may leave in an hour, whatever the price says.

## What it can't do

- Two false price sources get past it, up to the ceiling. Then it paid $9,857 for collateral worth $162 ([transaction](https://stellar.expert/explorer/testnet/tx/55112faef1d4f6d0ba111ab5fe905a880d3ea5e3c44a87d7572d05d437efd873)).
- At the two pools that lend today it checks new loans only. **People already in debt can still [take collateral out](docs/DOOR.md#what-the-switch-leaves-open) at a false price.**
- It doesn't stop liquidations at a false price. And anybody can use up the ceiling, so that honest people wait an hour or two.
- Apps have to change. Blend's own web app needs 8 added lines with [our library](packages/adapter/README.md), which isn't on npm, wasn't reviewed by Blend and doesn't help at the two pools that lend today.
- It doesn't replace a better price feed. In a new pool that [comes first](docs/WHY-NOT-A-FEED.md), because it costs less and no app has to change. An open pool can't change its feed.

[Every limit](docs/DOOR.md#limits)

## Try it

[Three minutes in your browser](JUDGE.md#three-minutes-in-your-browser), without a wallet. Or with Node 22.18 or newer, on Windows in Git Bash:

```sh
git clone https://github.com/Dakshhhhh-ops/firebreak && cd firebreak
bash scripts/try-door.sh   # five attacks on two equal pools
bash scripts/verify.sh     # our records: 1653 ok, 0 failed
```

## What we tested

- February again: with the token issuer's own price as second source, the lock [refuses both false prices of that night](eval/second-sources/README.md#the-token-of-february). We chose that source afterwards.
- [912 real loans](eval/real-loans/README.md): the price check would have passed 874. The other 38 it could not judge, and the lock would refuse those. 760 were repaid in the same transaction.
- About every hour a program runs that check on [each new loan](https://firebreak-stellar.vercel.app/#/door/real-loans) at the two pools that lend. They don't use the lock.
- Until 12 January 2027 a program attacks two of our test pools about every five minutes:

[![Attacks that the pool with the lock has paid so far](https://raw.githubusercontent.com/Dakshhhhh-ops/firebreak/attack-log/badge.svg)](https://github.com/Dakshhhhh-ops/firebreak/tree/attack-log)

February's [prices, loans and times](docs/DETAILS.md#the-incident-22-feb-2026-utc) and the pools' [code](vendor/README.md) are real. The [prices and money](docs/DETAILS.md#testnet) on the test network are ours, and we play lender and attacker. [Every test, also what went wrong](docs/VERIFICATION.md#what-we-tested)

## Which pools

**First the next pool.** It can [open with the whole lock](docs/NEW-POOL.md), which also checks collateral that people in debt take out. On some forks of Blend only part fits.

**Then the two that lend,** BLNT Fixed and Fixed v2.1, with a small helper contract. Neither has agreed to anything. We tell the owners of Fixed v2.1 to wait for an audit. [Pool by pool](docs/WHO-NEEDS-IT.md)

[All pages](docs/README.md) · Built for [Stellar Hacks: Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit), [first commit](https://github.com/Dakshhhhh-ops/firebreak/compare/76d0d49...main) 15 December 2026, 22:51 UTC · MIT licence, except other teams' files in [vendor/](vendor) and eval/
