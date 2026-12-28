<!-- headline:start. The next line is the title. A new one goes in only after what it says has run and is recorded. -->
# Firebreak: a lock for Blend pools that checks the price inside each loan
<!-- headline:end -->

For whoever [opens the next pool](docs/NEW-POOL.md) on Blend, a set of lending contracts on Stellar. BLNT Fixed and Fixed v2.1, which lend today, could get [part of it](#if-your-pool-is-already-open). Neither has agreed to anything. **Test network only, unaudited, used by no pool.**

[**Try to rob both pools**](https://firebreak-stellar.vercel.app/#/door) · [Judge guide](JUDGE.md) · [How to beat it](docs/HOW-TO-BEAT-FIREBREAK.md)

On 22 February 2026 somebody borrowed about $10.87M from YieldBlox, a pool on Blend, against a token whose price was wrong. It took three loans in 217 seconds. New loans [stopped](https://stellar.expert/explorer/public/tx/e351d036a15a91b5de3d5d2f8717a82adfffe171ce147398c1d44a56ee3e4a88) 71 minutes after the last one. Five days later the lenders were paid back [from outside the pool](docs/WHO-NEEDS-IT.md#how-february-ended).

**Firebreak keeps one of Blend's own settings,** the least collateral (security) a borrower must have, at a number nobody can reach, so the pool itself refuses every loan. Our contract, the price door, lowers it for one loan at a time, after the price has passed a check against its own past and a second source. Check and loan are one transaction, so no bot has to be faster than the attacker, and the pool's code stays as it is.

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
- Liquidations, the sale of loans that are no longer covered, go on at any price.
- Whatever borrows there has to change before the lock goes in: at the two pools that lend, [17 contracts](eval/real-loans/README.md#who-borrowed-and-through-what), and [120 lines in 5 files](examples/blend-ui/README.md) of Blend's own web app.

[Every limit](docs/DOOR.md#limits).

## Would it have stopped February?

In a test afterwards, yes. The token's issuer seems to write its own price on Stellar every five minutes. With that as the second price, the lock refuses at the two false rounds, when all three loans came, and [lends again five minutes later](eval/second-sources/README.md#the-token-of-february). We chose that source after the event, and a single key writes it.

Since 22 December 2026 that feed [moves a price by at most 10% a round](https://github.com/reflector-network/reflector-node/commit/cb138a3). In our test a plain pool still paid too much [after 10 to 20 minutes](eval/second-sources/README.md#a-feed-that-climbs-and-two-that-climb-together), and the lock with an honest second price refused all 69 rounds.

## Why not just a better price feed?

A new pool can open with a feed that gives no price when its sources disagree. [Price Guard](https://github.com/Plutoski/price-guard), another entry in this event, builds one. We wrote our own. With one wrong source it stops false loans too, and also false liquidations, which the lock doesn't. It is cheaper, and no app has to change. A feed that takes the majority of three also goes on when one source is wrong or gone, and there it was better for honest people than the lock. If two sources are wrong together, only the lock limits the loss: $1.34M in two hours instead of $11.46M. [All the numbers](docs/WHY-NOT-A-FEED.md), and [a pool with both](docs/DOOR.md#open-a-pool-with-the-door).

An open pool [can't change its feed](https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/config.rs).

## Run it

You need Node 22.18 or newer, on Windows Git Bash. No wallet or key.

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

- 118,800 systematic calls at a false price, on Blend's own pool code: nobody who still owed something got a loan or collateral. 425,647 random calls by five people who set both prices: no loss was larger than the ceiling counted. GitHub marks [that run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52169658305) failed, for a wrong set-up in one other test. Corrected, [all 83 tests pass](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52178293903), and they catch all 61 mistakes that we [planted](docs/MUTANTS.md). [What we tried](docs/DOOR-ATTACKS.md).
- A program checked the rule and the door's arithmetic for every possible input within stated bounds: [what is proven and what isn't](docs/PROOFS.md).
- Of 912 real loans at three pools, 17 to 27 December 2026, the price check would have passed 874. The other 38 it could not judge, and the lock would refuse those. 760 were repaid in the same transaction. [How](eval/real-loans/README.md).
- Five tools of others: 159 findings. We fixed 17 and left 142, for [reasons](docs/OUTSIDE-CHECKS.md) nobody outside has checked.
- Until 12 January 2027 a program attacks two such pools about every five minutes. [The count](https://github.com/Dakshhhhh-ops/firebreak/tree/attack-log):

[![How many attacks the pool with the price door has paid so far: see the branch attack-log](https://raw.githubusercontent.com/Dakshhhhh-ops/firebreak/attack-log/badge.svg)](https://github.com/Dakshhhhh-ops/firebreak/tree/attack-log)

## If your pool is already open

Where the admin has every right, the lock goes in whole. At the two that lend today the owners can only set the pool's status. There [a second small contract](docs/DOOR.md#a-pool-whose-admin-can-only-set-the-status) goes in between and has every new loan checked: a false price was [paid](https://stellar.expert/explorer/testnet/tx/504af984c75031c4c14d72e39d3a8293efce2c29a3cf12e5ea8511d9bf8e768c) before, and [refused](https://stellar.expert/explorer/testnet/tx/1791bd7f0f501c130f033a604614318c6ecae0327e7e8f34f36abd0f292774de) after. **People already in debt can still [take collateral out](docs/DOOR.md#what-the-switch-leaves-open) at a false price,** and the ceiling only slows that.

We put the lock into copies of both and repeated 842 real loans. 742 were repaid in the same transaction. Of the other 100, an hourly ceiling of 5% refused six, five from one account within eight minutes at BLNT Fixed. At 20% it would be one, but then the ceiling adds little when every price source lies. At a false price the lock refused every asset. [The rehearsal](docs/REHEARSAL.md) ran on a test machine with simulated signatures, and neither team had a part in it. [Check yours](https://firebreak-stellar.vercel.app/#/check).

Or a pool takes our **emergency stop**: after a bad price [anyone's bot](docs/handoff/bot.md) can end new loans, unpaid. That is a race, and a prepared attacker won [26 of 40](docs/RACE.md).

## Who needs it

Since 2020 wrong prices took $582.7 million from 57 lending protocols, in 62 cases, and $216.2 million came back. In hindsight [our rule would have refused 16 of the 20 largest](eval/attacks-elsewhere/README.md), 14 of them judged at prices read from the chains, if each price had been stored every five minutes. We didn't measure its false alarms there.

**First for the next pool.** On Blend's or BLNT's code it can open with the whole lock. Of the 15 opened pools we found, 10 opened in 2026, 6 of them on Precept's code, where it doesn't fit whole. Since February, new loans in the opened pools were switched off 17 times, 12 times by a pool's admin. We don't know why.

**Then for the two that lend.** They hold 88.1% of the money in all 15, and the lock fits both, for new loans only. 99.5% of that money is in Fixed v2.1, where one account holds 99.7% of the XLM and owes 99.8% of the USDC debt. Watch both: `node eval/real-loans/live.ts`.

Nobody has asked for the lock, and no pool uses it. For Fixed v2.1 it would cost about 282 XLM ($32) a year and 8 transactions, and we tell its owners to wait for an audit. [Pool by pool](docs/WHO-NEEDS-IT.md).

## Real, stand-in, missing

| | |
|---|---|
| Real | February's [prices, loans and times](docs/DETAILS.md#the-incident-22-feb-2026-utc), and the pools' [code](vendor/README.md) |
| Real | Every loan, refusal and race, also those we lost: [transactions](docs/PROOF.md) on the test network |
| Stand-in | [Prices and money](docs/DETAILS.md#testnet) are ours, and we play lender, attacker and bot |
| Missing | An outside audit, and a pool on the main network that uses Firebreak |

> [!NOTE]
> **Built for this event,** [Stellar Hacks: Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit). [First commit](https://github.com/Dakshhhhh-ops/firebreak/compare/76d0d49...main) 15 December 2026, 22:51 UTC. Not the other Stellar project called Firebreak.

## Read on

- [CLAIMS.md](CLAIMS.md): each claim with its source. [SECURITY.md](SECURITY.md): findings and open risks
- [docs/DETAILS.md](docs/DETAILS.md): commands, [how it works](docs/DETAILS.md#how-it-works), [how others compare](docs/DETAILS.md#how-this-compares). [eval/README.md](eval/README.md): false alarms and misses in ten months

MIT licence, except other teams' files in [vendor/](vendor) and eval/.
