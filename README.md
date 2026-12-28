<!-- headline:start. The next line is the title. A new one goes in only after what it says has run and is recorded. -->
# Firebreak: a lending pool that checks the price before it lends
<!-- headline:end -->

For whoever opens a lending pool on Stellar. Open pools can get part of it. **Test network only, unaudited, used by no pool.**

[**Try to rob both pools**](https://firebreak-stellar.vercel.app/#/door) · [Judge guide](JUDGE.md) · [How to beat it](docs/HOW-TO-BEAT-FIREBREAK.md)

On 22 February 2026 somebody borrowed about $10.87M from YieldBlox, a lending pool on Stellar that runs on Blend's contracts, against a token whose price was wrong. It took three loans in 217 seconds. New loans [stopped](https://stellar.expert/explorer/public/tx/e351d036a15a91b5de3d5d2f8717a82adfffe171ce147398c1d44a56ee3e4a88) 71 minutes after the last one. Five days later the lenders were paid back [from outside the pool](docs/WHO-NEEDS-IT.md#how-february-ended).

**Firebreak is a lock on the pool.** It keeps one of Blend's own settings, the least collateral (security) a borrower must have, at a number nobody can reach, so the pool itself refuses every loan. Our contract, the price door, lowers that number for one loan at a time, after the price has passed a check against its own past and against a second source. Check and loan are one transaction, so no bot has to be faster than the attacker, and the pool's code stays as it is.

<details><summary>How the lock works, step by step</summary>

```mermaid
sequenceDiagram
    participant B as Borrower
    participant D as Price door
    participant P as Blend pool
    Note over P: Closed. A loan straight<br/>at the pool fails.
    B->>D: ask for a loan
    Note over D: Do both price sources agree?<br/>Is there room under the ceiling?
    D->>P: lower the number: open
    D->>P: pass the loan on
    P->>B: the money
    D->>P: raise it again: closed
    Note over B,P: One transaction. If any step fails, all of it is undone.
```

</details>

<!-- attack:start (scripts/proof-table.ts) -->
<picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/img/attack-still.svg"><img src="docs/img/attack.svg" width="700" alt="The same false price hits two equal lending pools. Before it, both pay an honest loan of $10. At the false price the pool without Firebreak pays the attacker's loans of $14, $1,000, $9,857, together $10,871. The pool with Firebreak refuses all of them, so the attacker gets $0. The last loan is transaction e57a6a0de818134a61cf9461459e6d64036d441f9ee1ca487d1d26c950a4b403 on the pool without it and 0044d3a6eaa2a97571fea3c5c56b501686b94031ab69486d3e5bde2b57413285 on the pool with it."></picture>

The last loan, $9,857: [paid](https://stellar.expert/explorer/testnet/tx/e57a6a0de818134a61cf9461459e6d64036d441f9ee1ca487d1d26c950a4b403) without Firebreak, [refused](https://stellar.expert/explorer/testnet/tx/0044d3a6eaa2a97571fea3c5c56b501686b94031ab69486d3e5bde2b57413285) with it. **What still gets past the door:** once its second price source was false too, it [paid $9,857](https://stellar.expert/explorer/testnet/tx/55112faef1d4f6d0ba111ab5fe905a880d3ea5e3c44a87d7572d05d437efd873) for collateral worth $162.

<details><summary>Every loan with its transaction</summary>

| Who asks for how much | [Without Firebreak](https://stellar.expert/explorer/testnet/contract/CA7A3ASKROEQUXMFL5EPOPF2DKZCMP75HAUWJIP2BYPD35ECD6PGSO3Y) | [With Firebreak](https://stellar.expert/explorer/testnet/contract/CASX5QWD6ZV7HCN7FA4FNZUQLY6WUUAQ7URNCOOYZTSEOCUYKTZXDH63) |
|---|---|---|
| An honest user, $10 at the normal price | [paid](https://stellar.expert/explorer/testnet/tx/45e0a8c32670df5a4e0b1d41ea6598c6ce761c54e859d40183fa08ab2fdb201d) | [paid](https://stellar.expert/explorer/testnet/tx/331e87f6378bb51149fae2a2610be3e1545282758eaf07930b3f43b8921fbbfe) |
| The attacker, $14 at the false price | [paid](https://stellar.expert/explorer/testnet/tx/6be5a98fcd8f32dac511f7136a9e90e98da2c21c595dd6eb827260f87bb2054f) | [refused](https://stellar.expert/explorer/testnet/tx/91f1f377f0b9b914525e589d1464693b55e98ca63eeef4234c87ee826bf7fbdb) |
| The attacker, $1,000 at the false price | [paid](https://stellar.expert/explorer/testnet/tx/5d40c4ef9f8679fda36c2dd10f0a732773e42f95686df8323ddfc4914cfe0d3f) | [refused](https://stellar.expert/explorer/testnet/tx/c83e0beae864ed33bad05e3f6e1663eae7ff2ac2c5030236bd1e452d03897e5b) |
| The attacker, $9,857 at the false price | [paid](https://stellar.expert/explorer/testnet/tx/e57a6a0de818134a61cf9461459e6d64036d441f9ee1ca487d1d26c950a4b403) | [refused](https://stellar.expert/explorer/testnet/tx/0044d3a6eaa2a97571fea3c5c56b501686b94031ab69486d3e5bde2b57413285) |
| **The attacker got** | **$10,871** | **$0** |
| What still gets past the door: $9,857 for collateral worth $162, once its second price source is false too | not asked | **[paid](https://stellar.expert/explorer/testnet/tx/55112faef1d4f6d0ba111ab5fe905a880d3ea5e3c44a87d7572d05d437efd873)** |

Recorded on 27 December 2026, 20:43 to 20:49 UTC, on Stellar's test network, where tokens are worth nothing, at 1/1000 of February's amounts. We [set the false price](https://stellar.expert/explorer/testnet/tx/c6d0013abb8cfcd72e76f0e43dcd92f3ca9f79d1287868a04764412e614fc0e7). No bot was running, and nobody sent a stop. "Refused" is the door's own answer: the transaction went through and moved no money. Straight at the pool, past the door, the same loans failed ([1](https://stellar.expert/explorer/testnet/tx/3cf2058e7490d7ae613a52e5403dc3c7fdcc47be0e6a87361603cd93d9343af9), [2](https://stellar.expert/explorer/testnet/tx/81bf343cd48894c73e8138704691f37390d9e72fa559437f6ca4289f289fc258), [3](https://stellar.expert/explorer/testnet/tx/695e7c916a402ea20d3a033928b98291796e2ae254c30205103e2b46f6897daa)).

</details>
<!-- attack:end -->

[![Try to rob the pool yourself](docs/img/button.svg)](https://firebreak-stellar.vercel.app/#/door)

## What it can't do

- Two false price sources get through, up to a ceiling per hour.
- That ceiling looks at no price, so it stops honest people too. At 5% of what lenders had, it would have refused 45 of 264 real requests. Anybody can use it up, and then new loans wait an hour or two.
- It doesn't see liquidations, the sale of loans that are no longer covered. They go on at any price. At a false high one a borrower can end one that was right, as at every Blend pool.
- Without the pool's full admin role it checks new loans, but [not collateral that leaves](docs/DOOR.md#what-the-switch-leaves-open).
- Every app that borrows through it has to change: [120 lines in 5 files](examples/blend-ui/README.md) in Blend's own web app.

[The door in full, with every limit](docs/DOOR.md#limits).

## Would it have stopped February?

In a test afterwards, yes. The token's issuer seems to write its own price on Stellar every five minutes. With that as the second price, the lock refuses at the two false rounds, when all three loans came, and [lends again five minutes later](eval/second-sources/README.md#the-token-of-february). We chose that source after the event, and a single key writes it.

Since 22 December 2026 the feed that was wrong then [moves a price by at most 10% a round](https://github.com/reflector-network/reflector-node/commit/cb138a3). In our test a plain pool still paid too much [after 10 to 20 minutes](eval/second-sources/README.md#a-feed-that-climbs-and-two-that-climb-together). With the lock and an honest second price all 69 rounds were refused.

## Why not just a better price feed?

A new pool can open with a feed that gives no price when its sources disagree. [Price Guard](https://github.com/Plutoski/price-guard), another entry in this event, builds one. We wrote our own and ran it next to the door. With one wrong source it stops false loans too, and also false liquidations, which the door doesn't. It is cheaper, and no app has to change. If both sources are wrong, only the door limits the loss: $1.34M in two hours instead of $11.46M. While a feed is silent, no new liquidation can start. Both together lost least: [the numbers](docs/WHY-NOT-A-FEED.md).

An open pool [can never change its feed](https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/config.rs).

## Run it

You need Node 22.18 or newer, and Git Bash on Windows. No wallet, no key.

```sh
git clone https://github.com/Dakshhhhh-ops/firebreak && cd firebreak

# Attack two equal pools in five ways. About 75 seconds
bash scripts/try-door.sh

# Open a Blend pool of your own with the door. About 4 minutes
npm ci --prefix packages/sdk && node scripts/new-pool.ts

# Look up our records on the network. Ends with "1643 ok, 0 failed"
bash scripts/verify.sh
```

## What we tested

- 118,800 systematic calls at a false price, on Blend's own pool code: nobody who still owed something got a loan or collateral. 425,647 random calls by five people who set both prices: no loss was larger than the ceiling counted. Both ran on version 2 of the door. [What we tried](docs/DOOR-ATTACKS.md).
- That version passes its 80 tests, and they catch all 61 mistakes that we [planted in it](docs/MUTANTS.md).
- A program checked the rule and the door's arithmetic for every possible input within stated bounds: [what is proven and what isn't](docs/PROOFS.md).
- 912 real loans, 760 of them flash loans paid back in the same transaction, from three pools on the main network, 17 to 27 December 2026: our rule would have refused 0. It could not judge 38 of them. [How](eval/real-loans/README.md). With RedStone or Chainlink as the second price, [all 910 requests](eval/second-sources/README.md) of the two pools that lend today would have passed.
- Five checking tools made by others: 159 findings. We fixed 17 and left 142, for [reasons](docs/OUTSIDE-CHECKS.md) that nobody outside has checked.
- Until 12 January 2027 a program attacks two more pools like these about every five minutes. [The count so far](https://github.com/Dakshhhhh-ops/firebreak/tree/attack-log), whoever wins:

[![How many attacks the pool with the price door has paid so far: see the branch attack-log](https://raw.githubusercontent.com/Dakshhhhh-ops/firebreak/attack-log/badge.svg)](https://github.com/Dakshhhhh-ops/firebreak/tree/attack-log)

## If your pool is already open

Where the admin has every right, the lock goes in whole. At the two pools that lend today, Fixed v2.1 and BLNT Fixed, the owners can only set the pool's status. There [a second small contract](docs/DOOR.md#a-pool-whose-admin-can-only-set-the-status) goes in between and has every new loan checked. **People already in debt can still take collateral out at a false price,** and the ceiling only slows that. On [our own copies](docs/DOOR.md#costs-and-checks) of both, one loan at one false price was [paid](https://stellar.expert/explorer/testnet/tx/504af984c75031c4c14d72e39d3a8293efce2c29a3cf12e5ea8511d9bf8e768c) before and [refused](https://stellar.expert/explorer/testnet/tx/1791bd7f0f501c130f033a604614318c6ecae0327e7e8f34f36abd0f292774de) after. Nobody at either pool has agreed or asked. [Which lock fits your pool?](https://firebreak-stellar.vercel.app/#/check)

Instead, a pool can take our **emergency stop**. Anyone can call a contract that checks the price by the owners' rules and stops new loans. It is a race, and somebody has to [run a bot](docs/handoff/bot.md), unpaid. A prepared attacker won [26 of 40](docs/RACE.md). Behind a price check like YieldBlox's, the stop won 20 of 20. [Walk through it](https://firebreak-stellar.vercel.app/#/overview/dry-run) · [How it works](docs/DETAILS.md#how-it-works)

## Who needs it

Nobody has asked us for it. Since 22 February 2026 new loans were switched off 17 times on the 15 opened pools we found on Blend and its forks: 12 times by a pool's admin and 5 times by Blend's own rule, which looks at the pool's insurance fund and not at prices. We don't know why. 8 of the 17 were on pools that hold less than $1,000 today.

10 of the 15 opened in 2026, but 8 of those run other code, and we have tried the door on Blend's alone. Fixed v2.1 has $108.25M supplied. Its owner is the [YieldBlox DAO Security Council](https://stellar.expert/explorer/public/account/GBCAS7XIGDRZY4BMABJMGGW7J3YTITRRV5BTEMFQE5ZZSSVWHHX2ZSS4), whose request made February's stop possible. We recommend that they only watch for now. [Pool by pool, and who else sees the need](docs/WHO-NEEDS-IT.md).

## What is real, what is a stand-in, what is missing

| | What | Check it |
|---|---|---|
| Real | February's prices, loans and times, and the pools' code: the same bytes as on the main network | [Minute by minute](docs/DETAILS.md#the-incident-22-feb-2026-utc), [the code](vendor/README.md) |
| Real | Every loan, refusal, stop and race: a transaction on the test network, also the ones we lost | [Step by step](docs/PROOF.md) |
| Stand-in | The prices and the money are ours, and we play lender, attacker and bot | [How we test](docs/DETAILS.md#testnet) |
| Missing | An audit by somebody outside, and a pool on the main network that uses Firebreak | [Open risks](SECURITY.md) |

> [!NOTE]
> **Built for this event,** [Stellar Hacks: Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit). The first commit is from 15 December 2026, 22:51 UTC. [Every change since then](https://github.com/Dakshhhhh-ops/firebreak/compare/76d0d49...main). This is not the other Stellar project called Firebreak.

## Read on

- [CLAIMS.md](CLAIMS.md): each claim here with its source. [SECURITY.md](SECURITY.md): what our reviews found, and what is open
- [docs/DETAILS.md](docs/DETAILS.md): all commands, and [how others compare](docs/DETAILS.md#how-this-compares)
- [eval/README.md](eval/README.md): the rule on ten months of real prices, with its false alarms and misses
- [CONTRIBUTING.md](CONTRIBUTING.md): where things are
- [experiments/](experiments): earlier ideas, not part of the lock

MIT licence, except [vendor/](vendor) (other teams' files, own licences).
