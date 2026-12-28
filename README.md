<!-- headline:start. The title says only what has run and is recorded. -->
# Firebreak: a lock for Blend pools that checks the price inside each loan
<!-- headline:end -->

On 22 February 2026 one price was wrong, and a lending pool on Stellar paid out about $10.87M against it. Firebreak is a lock that checks the price before such a pool pays. **Test network only, unaudited, used by no pool.**

<!-- film: this line becomes "Watch the film" with its link -->
[![Try to rob the pool yourself](docs/img/button.svg)](https://firebreak-stellar.vercel.app/#/door)

[Judge guide](JUDGE.md) · [How to beat it](docs/HOW-TO-BEAT-FIREBREAK.md)

## One false price, two equal pools

<!-- attack:start (scripts/proof-table.ts) -->
<picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/img/attack-still.svg"><img src="docs/img/attack.svg" width="700" alt="The same false price hits two equal lending pools. The one without Firebreak pays the attacker $10,871 in 3 loans, and the one with it pays $0."></picture>

- Without the lock, the last loan, $9,857, was [paid](https://stellar.expert/explorer/testnet/tx/e57a6a0de818134a61cf9461459e6d64036d441f9ee1ca487d1d26c950a4b403).
- With the lock, the same loan was [refused](https://stellar.expert/explorer/testnet/tx/0044d3a6eaa2a97571fea3c5c56b501686b94031ab69486d3e5bde2b57413285).
- **Two false price sources still get past it.** Then the lock [paid $9,857](https://stellar.expert/explorer/testnet/tx/55112faef1d4f6d0ba111ab5fe905a880d3ea5e3c44a87d7572d05d437efd873) for collateral worth $162.

This is test money, at 1/1000 of February's amounts. An explorer calls the refused loan "successful", because the lock answered "refused" and moved no money. [Our proof page](https://firebreak-stellar.vercel.app/#/proof) checks that answer against the ledger, even after public servers drop it. [Every loan](docs/PROOF.md#the-price-door)
<!-- attack:end -->

## Who it is for

People who lend through Blend, lending contracts on Stellar. In the two pools that lend today, 102 accounts have deposits of more than $1. Accounts aren't people: 13 of them are contracts, and one vault can stand for many. One account holds 73% of the deposits in the larger pool. Only a pool's owners can install the lock. **Nobody has asked for it.**

The pool in February was YieldBlox. New loans [stopped](https://stellar.expert/explorer/public/tx/e351d036a15a91b5de3d5d2f8717a82adfffe171ce147398c1d44a56ee3e4a88) 71 minutes after the last one. Five days later the losses of 430 accounts were made up [from outside the pool](docs/WHO-NEEDS-IT.md#how-february-ended), half of them below $253. No pool can count on that.

## How it works

The lock keeps the pool closed with one of Blend's own settings. It opens the pool for one loan at a time, after two price sources agree. Check and loan are one transaction, so no bot has to be faster than the attacker. The owners also set a ceiling: how much may leave in an hour, whatever the price says. [Step by step](docs/DOOR.md#how-it-works)

## What it can't do

- It doesn't replace a better price feed. In a new pool that [comes first](docs/WHY-NOT-A-FEED.md), because it costs less and no app has to change. The lock then limits the loss when most of its sources are wrong together. An open pool can't change its feed.
- Two false price sources get past it, up to the ceiling. The ceiling stops honest people too. Anybody can use it up, and then new loans wait an hour or two.
- Apps have to change. With [our library of 193 lines](packages/adapter/README.md) Blend's own web app needs 8 added lines. It isn't on npm, and nobody at Blend asked for it or reviewed it. It doesn't help at the two pools that lend today, where [17 contracts](eval/real-loans/README.md#who-borrowed-and-through-what) would have to change.
- At those two pools it checks new loans only. **People already in debt can still [take collateral out](docs/DOOR.md#what-the-switch-leaves-open) at a false price.**
- Liquidations go on at any price.

[Every limit](docs/DOOR.md#limits)

## Try it

[Three minutes in your browser](JUDGE.md#three-minutes-in-your-browser), without a wallet. Or with Node 22.18 or newer, on Windows in Git Bash:

```sh
git clone https://github.com/Dakshhhhh-ops/firebreak && cd firebreak
bash scripts/try-door.sh   # five attacks on two equal pools
bash scripts/verify.sh     # our records: 1643 ok, 0 failed
```

## What we tested

- February again, in a test: with the token issuer's own price as second source, the lock [refuses both false prices of that night](eval/second-sources/README.md#the-token-of-february). We chose that source afterwards.
- 118,800 systematic calls at a false price, on Blend's own pool code: no new loan stayed open, and nobody in debt got collateral out. GitHub marks [that run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52169658305) as failed, for a wrong set-up in one other test.
- About every hour a program runs our price check on each new loan at the two pools that lend, and [shows the answers](https://firebreak-stellar.vercel.app/#/door/real-loans). Nobody there uses the lock. The loans were made without it.
- Until 12 January 2027 a program attacks two such pools about every five minutes:

[![Attacks that the pool with the lock has paid so far](https://raw.githubusercontent.com/Dakshhhhh-ops/firebreak/attack-log/badge.svg)](https://github.com/Dakshhhhh-ops/firebreak/tree/attack-log)

[Every test, also what went wrong](docs/VERIFICATION.md#what-we-tested)

## Which pools

**First the next pool.** It can [open with the whole lock](docs/NEW-POOL.md), which also checks collateral that people in debt take out. On some forks of Blend only part fits.

**Then the two that lend,** BLNT Fixed and Fixed v2.1, with a small helper contract. Neither has agreed to anything. We tell the owners of Fixed v2.1 to wait for an audit. [Pool by pool](docs/WHO-NEEDS-IT.md)

## Real, stand-in, missing

| | |
|---|---|
| Real | February's [prices, loans and times](docs/DETAILS.md#the-incident-22-feb-2026-utc), the pools' [code](vendor/README.md), and every [test transaction](docs/PROOF.md) |
| Stand-in | [Prices and money](docs/DETAILS.md#testnet) are ours. We play lender, attacker and bot |
| Missing | An outside audit, and a pool on the main network that uses Firebreak |

[All pages](docs/README.md) · Built for [Stellar Hacks: Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit), [first commit](https://github.com/Dakshhhhh-ops/firebreak/compare/76d0d49...main) 15 December 2026, 22:51 UTC · MIT licence, except other teams' files in [vendor/](vendor) and eval/
