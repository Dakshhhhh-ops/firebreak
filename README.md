<!-- headline:start. The next line is the title. A new one goes in only after what it says has run and is recorded. -->
# Firebreak: a lending pool that checks the price before it lends
<!-- headline:end -->

For whoever opens a new lending pool on Stellar. **Test network only, unaudited, and no pool uses it yet.**

[**Try to rob both pools**](https://firebreak-stellar.vercel.app/#/door) · [Judge guide](JUDGE.md) · [How to beat it](docs/HOW-TO-BEAT-FIREBREAK.md)

On 22 February 2026 somebody borrowed about $10.87M from YieldBlox, a lending pool on Stellar that runs on Blend's contracts, against a token whose price was wrong. It took three loans in 217 seconds. New loans [stopped](https://stellar.expert/explorer/public/tx/e351d036a15a91b5de3d5d2f8717a82adfffe171ce147398c1d44a56ee3e4a88) 71 minutes after the last one. Five days later the lenders were paid back [from outside the pool](docs/WHO-NEEDS-IT.md#how-february-ended).

**Firebreak is a lock on the pool.** It keeps one of Blend's own settings, the least collateral (security) a borrower must have, at a number nobody can reach, so the pool itself refuses every loan. Our contract, the price door, lowers that number for one loan at a time, after the price has passed a check against its own past and against a second source. Check and loan are one transaction, so no bot has to be faster than the attacker, and the pool's code stays as it is.

<!-- attack:start (scripts/proof-table.ts) -->
<picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/img/attack-still.svg"><img src="docs/img/attack.svg" width="700" alt="The same false price hits two equal lending pools. Before it, both pay an honest loan of $10. At the false price the pool without Firebreak pays the attacker's loans of $14, $1,000, $9,857, together $10,871. The pool with Firebreak refuses all of them, so the attacker gets $0. The last loan is transaction 7cb6554f3ab2f31f27f3378c89fbd182155ca85638bf2f96f15398e70205e309 on the pool without it and 425c3fd02863e5c3148676905a820235a397314fece7658a1af2dd68955bfa5a on the pool with it."></picture>

The last loan, $9,857: [paid](https://stellar.expert/explorer/testnet/tx/7cb6554f3ab2f31f27f3378c89fbd182155ca85638bf2f96f15398e70205e309) without Firebreak, [refused](https://stellar.expert/explorer/testnet/tx/425c3fd02863e5c3148676905a820235a397314fece7658a1af2dd68955bfa5a) with it. **What still gets past the door:** once its second price source was false too, it [paid $9,857](https://stellar.expert/explorer/testnet/tx/c874f444a6324f07c85da95ad97672d810b9728e1b673fceff9e76738e3f2959) for collateral worth $162.

<details><summary>Every loan with its transaction</summary>

| Who asks for how much | [Without Firebreak](https://stellar.expert/explorer/testnet/contract/CBCDUOKVKW2RNVHPNWWTGVQJRDKVGP24HKBSRNK2VUUOOG5GF3FMG4FZ) | [With Firebreak](https://stellar.expert/explorer/testnet/contract/CAD5KOWVNF6RXJMGJU3HROVABOEL7HOWVAXZTTUHD6FTGKHLMIV3YSG6) |
|---|---|---|
| An honest user, $10 at the normal price | [paid](https://stellar.expert/explorer/testnet/tx/538107747fa570ee313fcd6246f7fe3d36a06d4857105c976c5ff2e2ef76c4f1) | [paid](https://stellar.expert/explorer/testnet/tx/656fb00311e0d74af2c5b263e4ddc66b3ff6f33885ad1e39301bc4c88281565d) |
| The attacker, $14 at the false price | [paid](https://stellar.expert/explorer/testnet/tx/784d53c102e6ffb92578843ba4e79a889f74a088306a4c676fc031432bf0a66e) | [refused](https://stellar.expert/explorer/testnet/tx/5e33771f029351968783da2ee4971b1999f8c0613b1e386fc4f308223d888bd5) |
| The attacker, $1,000 at the false price | [paid](https://stellar.expert/explorer/testnet/tx/3be171ea08942b6b88ef27a8e9b8e89e035a803ae1f56ff4991fd61d6234fb13) | [refused](https://stellar.expert/explorer/testnet/tx/ec370485c6eaad90f0a0f4c2b4593ddd37f218585ae7dae3e3558d38e8e9e2e8) |
| The attacker, $9,857 at the false price | [paid](https://stellar.expert/explorer/testnet/tx/7cb6554f3ab2f31f27f3378c89fbd182155ca85638bf2f96f15398e70205e309) | [refused](https://stellar.expert/explorer/testnet/tx/425c3fd02863e5c3148676905a820235a397314fece7658a1af2dd68955bfa5a) |
| **The attacker got** | **$10,871** | **$0** |
| What still gets past the door: $9,857 for collateral worth $162, once its second price source is false too | not asked | **[paid](https://stellar.expert/explorer/testnet/tx/c874f444a6324f07c85da95ad97672d810b9728e1b673fceff9e76738e3f2959)** |

Recorded on 27 December 2026, 16:09 to 16:14 UTC, on Stellar's test network, where tokens are worth nothing, at 1/1000 of February's amounts. We [set the false price](https://stellar.expert/explorer/testnet/tx/9cf29635dcee94314ec076fe037d91ab5f9cf988d2f86983cf851476f0d32223). No bot was running, and nobody sent a stop. "Refused" is the door's own answer: the transaction went through and moved no money. Straight at the pool, past the door, the same loans failed ([1](https://stellar.expert/explorer/testnet/tx/3bc1689dd6c6906cc7e08c04ddb2b19daddac8272461f011b02ea407d1463505), [2](https://stellar.expert/explorer/testnet/tx/257c09572b6ac23abf68c679d6c1a488fe84303726566ae7a1134d5e3b152c55), [3](https://stellar.expert/explorer/testnet/tx/429fe710fa2a4e5b82103e7bc9b61c5ccec68994e60f19f570ae992dbbaca340)).

</details>
<!-- attack:end -->

[![Try to rob the pool yourself](docs/img/button.svg)](https://firebreak-stellar.vercel.app/#/door)

## What it can't do

- Two false price sources get through, as in the run above, up to a ceiling per hour.
- That ceiling looks at no price, so it stops honest people too. At 5% of what lenders had, it would have refused 45 of 264 real requests, 40 of them in one small pool. Anybody can use it up, and then new loans wait an hour or two.
- It doesn't see liquidations, the sale of loans that are no longer covered. They go on, also at a wrong price.
- It needs the pool's full admin role, and [two changed lines](docs/DOOR.md#for-an-app) in every app that wants to borrow there.

[The door in full, with every limit](docs/DOOR.md#limits).

## Not a replay of that night

The second price source in our run is our own. In February the token had one other price on Stellar, 15 hours old and in a form our contract can't read. So the door would have refused every loan against it, honest ones too. Today RedStone publishes one about every 12 hours.

Since 22 December 2026 the feed that was wrong then [moves a price by at most 10% a round](https://github.com/reflector-network/reflector-node/commit/cb138a3). The same false price would now need about four hours. Our limit is 7.5%, so the door should refuse from the first step on. We have not tested that.

## Why not just a better price feed?

A new pool can open with a feed that gives no price when its sources disagree. [Price Guard](https://github.com/Plutoski/price-guard), another entry in this event, builds one. It needs no admin role, and no app has to change.

A Blend pool [can never change its feed](https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/config.rs), and while such a feed gives no price, [nobody can be liquidated either](https://github.com/Plutoski/price-guard/blob/99f2b27/README.md). With the door liquidations go on, the owners can take it out with one call, and its ceiling holds even when every price is false.

## Run it

You need Node 22.18 or newer, and Git Bash on Windows. No wallet, no key.

```sh
git clone https://github.com/Dakshhhhh-ops/firebreak && cd firebreak

# Attack two equal pools in five ways. A bit more than a minute
bash scripts/try-door.sh

# Open a new Blend pool of your own with the door, on the test network. About 4 minutes
npm ci --prefix packages/sdk && node scripts/new-pool.ts

# Look up our recorded runs on the network. Ends with "1131 ok, 0 failed"
bash scripts/verify.sh
```

## What we tested

- 118,800 systematic calls at a false price, on Blend's own pool code: nobody who still owed something got a loan or collateral. 874,770 random calls by five people who set both prices: no loss was larger than the ceiling counted. [What we tried](docs/DOOR-ATTACKS.md).
- 912 real loans, 771 of them flash loans, from three pools on the main network, 17 to 27 December 2026: our rule would have refused 0. It could not judge 38 of them, because one pool takes a fixed price for USDC. [Our own recomputation](eval/real-loans/README.md).
- Five checking tools made by other people: 159 findings. We fixed 17 and left 142, each with [our reason](docs/OUTSIDE-CHECKS.md). Nobody outside has checked those reasons.
- GitHub built the four contracts from this code and [signed the result](docs/OUTSIDE-CHECKS.md#check-that-the-contracts-were-built-from-this-code).
- Until 12 January 2027 a program attacks two more pools like these about every five minutes. [The count so far](https://github.com/Dakshhhhh-ops/firebreak/tree/attack-log), whoever wins:

[![How many attacks the pool with the price door has paid so far: see the branch attack-log](https://raw.githubusercontent.com/Dakshhhhh-ops/firebreak/attack-log/badge.svg)](https://github.com/Dakshhhhh-ops/firebreak/tree/attack-log)

## How the lock works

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

## If your pool is already open

Then there is our **emergency stop**. When a price looks wrong, anyone can call a contract that checks it, by rules the owners set before, and stops new loans. The owners hand over the switch for new loans and keep everything else. A pool can have the lock or the stop, not both.

It is a race, and somebody has to run a bot. A prepared attacker won [26 of 40](docs/RACE.md). Behind a price check like YieldBlox's, the stop won 20 of 20. [Walk through it](https://firebreak-stellar.vercel.app/#/overview/dry-run) · [How it works](docs/DETAILS.md#how-it-works)

## Who needs it

Nobody has asked us for it. Since 22 February 2026 new loans were switched off 17 times on the 15 opened pools we found on Blend and its forks: 12 times by a pool's admin and 5 times by Blend's own rule, which looks at the pool's insurance fund and not at prices. 8 of the 17 were on pools that hold less than $1,000 today, and we don't know why anyone did it.

The door is for new pools. 10 of the 15 opened in 2026, but 8 of those run other code, and we have tried the door on Blend's alone. Two of the 15 lend today, and neither can take the door. The larger one, Fixed v2.1 with $108.25M supplied, could install the emergency stop with 4 of 7 signatures. They belong to the [YieldBlox DAO Security Council](https://stellar.expert/explorer/public/account/GBCAS7XIGDRZY4BMABJMGGW7J3YTITRRV5BTEMFQE5ZZSSVWHHX2ZSS4), the account whose request made February's stop possible. We recommend that they only watch for now. They have not agreed to anything. [Pool by pool, and who else sees the need](docs/WHO-NEEDS-IT.md).

## What is real, what is a stand-in, what is missing

| | What | Check it |
|---|---|---|
| Real | February's prices, loans and times | [Minute by minute](docs/DETAILS.md#the-incident-22-feb-2026-utc) |
| Real | The code of our test pools: the same bytes as on the main network | [Where it is from](vendor/README.md) |
| Real | Every loan, refusal, stop and race: a transaction on the test network, also the ones we lost | [Step by step](docs/PROOF.md) |
| Stand-in | The prices, the people and the money. We write the prices and play lender, attacker and bot | [How we test](docs/DETAILS.md#testnet) |
| Missing | An audit by somebody outside, and a pool on the main network that uses Firebreak | [Open risks](SECURITY.md) |
| Missing | Pay for whoever runs the emergency stop's bot | [The bot](docs/handoff/bot.md) |

> [!NOTE]
> **Built for this event,** [Stellar Hacks: Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit). The first commit is from 15 December 2026, 22:51 UTC. [Every change since then](https://github.com/Dakshhhhh-ops/firebreak/compare/76d0d49...main). This is not the other Stellar project called Firebreak.

## Read on

- [CLAIMS.md](CLAIMS.md): each claim here with its source. [SECURITY.md](SECURITY.md): what our reviews found, and what is open
- [docs/DETAILS.md](docs/DETAILS.md): longer explanations, all commands, and [how others compare](docs/DETAILS.md#how-this-compares)
- [eval/README.md](eval/README.md): the rule on ten months of real prices, with its false alarms and misses
- [CONTRIBUTING.md](CONTRIBUTING.md): where things are
- [experiments/](experiments): earlier ideas. Tested on every push, not deployed, and not part of the lock

MIT licence.
