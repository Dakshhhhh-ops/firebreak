<!-- headline:start. The next line is the title. A new one goes in only after what it says has run and is recorded. -->
# Firebreak: one attack, two lending pools. One paid, one refused
<!-- headline:end -->

**A circuit breaker inside the loan, for Blend lending pools on Stellar.** Testnet only. Unaudited.

[**Try to rob both pools**](https://firebreak-stellar.vercel.app/#/door) · [Judge guide](JUDGE.md) · [How it works](#how-the-door-works) · [Walk through the emergency stop](https://firebreak-stellar.vercel.app/#/overview/dry-run) · [Replay February](https://firebreak-stellar.vercel.app/#/replay)

**What happened.** On 22 February 2026 somebody borrowed about $10.87M from YieldBlox, a lending pool on the Stellar network, against a token whose price was wrong. It took three loans in 217 seconds. New borrowing [stopped](https://stellar.expert/explorer/public/tx/e351d036a15a91b5de3d5d2f8717a82adfffe171ce147398c1d44a56ee3e4a88) 71 minutes after the last one. Five days later the lenders were paid back from outside the pool, in [514 payments](docs/WHO-NEEDS-IT.md#how-february-ended). No pool can count on that.

**What we built: a lock on the pool that opens only for a checked price.** Collateral is what a borrower leaves with the pool as security. Every pool on Blend's current code has a setting for the least collateral that somebody in debt must have. Our price door keeps that number so high that nobody can reach it, so the pool itself refuses every loan. Whoever wants to borrow asks the door. It compares each price with the ones before it and with a second source. If they pass, it lowers the number, passes the loan on and raises the number again. If a price is wrong, nothing is lent.

The check and the loan are one transaction, so there is nothing to race, and no bot has to be awake. The pool's code stays as it is.

**Why not just a better price feed?** With one wrong source, a feed that refuses it stops false loans too, and no app has to change. But an open pool [can't change its feed](https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/config.rs). While a feed is silent, no new liquidation can start. If both sources are wrong, only the door limits what leaves per hour. A new pool can have both, which lost least: [what we measured](docs/WHY-NOT-A-FEED.md).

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

[![How many attacks the pool with the price door has paid so far: see the branch attack-log](https://raw.githubusercontent.com/Dakshhhhh-ops/firebreak/attack-log/badge.svg)](https://github.com/Dakshhhhh-ops/firebreak/tree/attack-log)

**The same attack, about every five minutes.** Until 12 January 2027 a program attacks two more pools like these in five ways, straight at the pool and through the door. Every round is written down, whoever wins, and [the count](https://github.com/Dakshhhhh-ops/firebreak/tree/attack-log) is renewed about every 10 minutes. [How the log works](docs/ATTACK-LOG.md).

## Run it

You need Node 22.18 or newer, and Git Bash on Windows. No wallet and no key.

```sh
git clone https://github.com/Dakshhhhh-ops/firebreak && cd firebreak

# Attack two equal pools in five ways and see what each attack got. A bit more than a minute
bash scripts/try-door.sh

# Open a new Blend pool of your own with the door, on the test network. About 4 minutes
npm ci --prefix packages/sdk && node scripts/new-pool.ts

# Look up our recorded runs of both parts on the test network
bash scripts/verify.sh
```

The first two make their own test wallets. The last one ends with "1131 ok, 0 failed". For the website on your own computer: `npm ci --prefix packages/web`, then `npm run dev --prefix packages/web`.

## Two parts

A pool can have one of them, not both.

| | The price door | The emergency stop |
|---|---|---|
| For | New pools | Pools that are already open |
| At a wrong price | The loan is refused in the borrower's own transaction | New loans stop for everybody. Anyone can end that after 6 normal prices and about 30 minutes |
| Who has to act | Nobody | Anyone, usually a bot. A contract checks the price first |
| What the owners give it | The right to change every setting of the pool | The switch for new loans |
| Tested with | 237,600 systematic and 874,770 random calls on Blend's own pool code, which [found no way past it](docs/DOOR-ATTACKS.md) | [Races](docs/RACE.md). A prepared attacker won **26 of 40**. Behind a price check like YieldBlox's, the stop won **20 of 20** |
| What gets through | Two false price sources, or a slow climb, up to the ceiling per hour. Liquidations (the sale of loans that are no longer covered) go past it | Any loan that is faster |

**On 912 real loans** that three pools on the main network gave from 17 to 27 December 2026, the rule of both parts would have refused 0. It could not judge 38 of them, because one pool takes a fixed price for USDC. Those were quiet days, and this is [our own recomputation](eval/real-loans/README.md). [A live test](eval/forward/RULE.md) runs from 27 December 2026, 15:00 UTC, to 29 December 2026, 16:00 UTC, with [the prices in public](https://github.com/Dakshhhhh-ops/firebreak/tree/live-log). We expect no alarm, which would prove little.

**What the door costs honest people.** Its ceiling looks at no price. At 5% of what lenders had, it would have refused 45 of 264 real requests, 40 of them in one small pool. Anybody can use it up for little more than fees, and then new loans wait for an hour or two. Other apps can't borrow there until they call the door, which takes [two changed lines](docs/DOOR.md#for-an-app). [All limits](docs/DOOR.md#limits).

**Nobody outside has audited Firebreak, it runs on the test network only, and no pool uses it.** Five checking tools made by other people have looked at this code, and every point they raised has [our answer in public](docs/OUTSIDE-CHECKS.md). GitHub built the four contracts from this code and [signed the result](docs/OUTSIDE-CHECKS.md#check-that-the-contracts-were-built-from-this-code).

[How to beat Firebreak](docs/HOW-TO-BEAT-FIREBREAK.md) lists every way we know. If you find another, [tell us](https://github.com/Dakshhhhh-ops/firebreak/issues/2).

## How the door works

```mermaid
sequenceDiagram
    participant B as Borrower
    participant D as Price door
    participant P as Blend pool
    Note over P: Closed. A loan straight<br/>at the pool fails.
    B->>D: ask for a loan
    Note over D: Do both price sources agree?<br/>Is there room under the hourly ceiling?
    D->>P: lower the number: open
    D->>P: pass the loan on
    P->>B: the money
    D->>P: raise it again: closed
    Note over B,P: One transaction. If any step fails, all of it is undone.
```

The owners can take the pool back with one call. [The door in full](docs/DOOR.md). For the emergency stop: [how it works](docs/DETAILS.md#how-it-works), [the full rules](docs/SPEC.md).

## Who can use it

| If you are… | Start here | What you can decide |
|---|---|---|
| A pool owner or governance delegate | [Check a pool](https://firebreak-stellar.vercel.app/#/check) · [Try a policy](https://firebreak-stellar.vercel.app/#/policy) | Who can authorize a change? Which rules deserve a trial in Shadow mode, which records and stops nothing? |
| A risk operator | [Risk dashboard](https://firebreak-stellar.vercel.app/#/risk) · [Watcher runbook](docs/OPERATIONS.md) | Do prices and available bids support a loan? Has monitoring fallen behind? |
| A supplier or borrower | [Proof](https://firebreak-stellar.vercel.app/#/proof) · [Alerts](docs/ALERTS.md) | Which transactions were possible during the pause? |
| A Stellar developer | [Soroban contracts](contracts) · [SDK](packages/sdk) · [Native integration](docs/RISK-AND-NATIVE.md) | Can an existing pool use the emergency stop, or can a new pool check prices during the loan? |

<details><summary>The same from a terminal</summary>

In the folder you cloned above:

```sh
# You lend money to Fixed v2.1 and a price looks odd. This warns and stops nothing
curl https://firebreak-stellar.vercel.app/api/verdict

# You build an app on Blend: the same for any pool, before your app lends to it. This one is YieldBlox
curl "https://firebreak-stellar.vercel.app/api/verdict?pool=CCCCIQSDILITHMM7PBSLVDT5MISSY7R26MNZXCX4H7J5JQ5FPIYOGYFS"

# You run a bot, or think about it: every counted race again, the lost ones too
npm ci --prefix packages/sdk && node scripts/race-report.ts

# Your users borrow from a pool with the door: the same loans without it and with it, sent with Blend's own toolkit
(cd examples && npm ci && node borrow-through-the-door.ts)

# You plan a pool with the door for the main network: every call in order. Sends nothing
npm ci --prefix packages/sdk && node scripts/new-pool.ts --plan
```

The first two answer `ok`, `would_stop` or `cannot_judge` for each asset. Only the one with Blend's toolkit sends anything: test loans from a new wallet. We pasted each command into a fresh copy of this repository on 27 December 2026.

</details>

## Who needs it

YieldBlox runs on Blend, a set of contracts for lending pools. We read the whole history of the 15 opened pools we found on Blend and its forks. **Since April 2025 new loans were switched off 17 times:** 12 times by a pool's admin, by hand, and 5 times by Blend's own rule, which looks at the pool's insurance fund and not at prices. 10 opened in 2026, and new pools are who the door is for. Of the pools that are open now, the largest is Fixed v2.1, with $108.25M supplied. It could install the emergency stop with 4 of its owners' 7 signatures. They have not agreed.

Two teams that want to build Blend's next version argue in public for the same kind of limits. None of them asked for Firebreak or endorses it. On 27 December 2026 we asked [on Blend's own board](https://github.com/blend-capital/blend-contracts-v2/discussions/69) what the door misses. [Pool by pool, and who else sees the need](docs/WHO-NEEDS-IT.md).

## Emergency stop dry run

**A supplier wants to withdraw while someone else wants to borrow against an inflated price. Which transaction should the pool allow?**

[![Six recorded testnet steps. A normal trigger fails, Shadow records a spike, Active pauses loans, a loan fails, a supplier withdraws and borrowing reopens.](docs/img/dry-run.gif)](https://firebreak-stellar.vercel.app/#/overview/dry-run)

The walkthrough follows [recorded transactions](docs/PROOF.md#the-emergency-stop-and-the-way-in-and-out) with staged prices. A loan that passed simulation before the stop failed after it. A supplier could still withdraw. An outside caller reopened borrowing after the required hold and clean prices. It needs no wallet and, once it is loaded, no network. [Read the transcript and inspect each receipt](docs/PRESENTATION.md#six-steps-without-animation).

## The decisions behind the design

<details><summary>Five questions we faced, what we built, and the limit that remains</summary>

![The policy checks prices on-chain. Normal readings refuse the trigger, Shadow records a breach, and Active can pause borrowing through the guardian.](packages/web/public/decision.svg)

| Question we faced | What we built | Remaining limit |
|---|---|---|
| Can someone keep pressing the alarm? | The policy rejects unsupported triggers. Duplicates cannot restart the hold. Three openings in an hour flag review. | Sustained manipulation can prolong restrictions. [Try the Resilience Lab](https://firebreak-stellar.vercel.app/#/resilience). |
| What if the watcher misses the loan? | The [price door](docs/DOOR.md) checks prices inside the loan. The separate [Native adapter](contracts/firebreak-native) explores this through the oracle in local tests. | The deployed guardian still races a separate transaction. The price door needs full pool administration. |
| What if the watcher crashes? | [SQLite and reconciliation](crates/watcher/src/journal.rs) restore retained incident records. A heartbeat reports errors, progress and poll latency. | A separate monitor must detect missing heartbeats. Retained records omit some intermediate events. |
| What if two quotes agree but the market is thin? | [Recorded market evidence](docs/RISK-AND-NATIVE.md) compares two on-chain quotes, a separate exchange trade and Stellar bids. | The two on-chain quotes share a provider. The experimental depth reporter is trusted. |
| What if the old baseline is wrong? | A [local governance contract](contracts/firebreak-review) binds the decision to the original evidence hash. | Recording a decision cannot change the baseline or lift the hold. |

</details>

## What is real, what is a stand-in, what is missing

| | What | Check it |
|---|---|---|
| **Real** | February's prices, loans and times | [Minute by minute](docs/DETAILS.md#the-incident-22-feb-2026-utc) |
| **Real** | The code of our test pools and of the owners' admin contract: the same bytes as on the main network | [Where the code is from](vendor/README.md) |
| **Real** | Every loan, refusal, stop and race: a transaction on the test network, also the ones we lost | [Proof, step by step](docs/PROOF.md) |
| **Stand-in** | The prices, the people and the money. We write the prices and play lender, attacker and bot. One person holds all seven owner keys. Test XLM stands for the token in February | [How we test](docs/DETAILS.md#testnet) |
| **Missing** | An audit by somebody outside, and a pool on the main network that uses Firebreak | [Open risks](SECURITY.md) |
| **Missing** | Pay for whoever sends the emergency stop. The owners, or anybody else, have to run a bot | [The bot](docs/handoff/bot.md) |
| **Missing** | An alert seen to arrive in a real Discord or Telegram channel | [Alerts](docs/ALERTS.md) |

> [!NOTE]
> **Built for this event.** The first commit is from 15 December 2026, 22:51 UTC. [See every change since then](https://github.com/Dakshhhhh-ops/firebreak/compare/76d0d49...main). The event is [Stellar Hacks: Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit). Judges: [JUDGE.md](JUDGE.md) is a three-minute tour.

## Road ahead

1. **Measure reliability across hosts.** Run watchers with independent providers and keys. Publish missed incidents, confirmation latency and recovery time under outages.
2. **Validate the sources.** Evaluate independent feeds, stale reports and disappearing bids. Publish false alarms per asset before recommending an active rule.
3. **Rehearse with a willing pool.** Seek external review and owner approval for a Shadow pilot. Exercise exits, recovery and rollback before considering enforcement. Existing-pool reserve isolation requires Blend support.

[Operations and roadmap status](docs/OPERATIONS.md) · [Verification](docs/VERIFICATION.md) · [Open risks](SECURITY.md) · [Testnet receipts](docs/PROOF.md) · [Presentation guide](docs/PRESENTATION.md)

## Read on

- [docs/DOOR.md](docs/DOOR.md): the price door in full. [docs/DOOR-ATTACKS.md](docs/DOOR-ATTACKS.md): what we tried against it
- [docs/RACE.md](docs/RACE.md): the counted races. [eval/README.md](eval/README.md): the rule on ten months of real prices, false alarms and misses included
- [docs/DETAILS.md](docs/DETAILS.md): the longer explanations, all commands, and [how others compare](docs/DETAILS.md#how-this-compares)
- [Risk page](https://firebreak-stellar.vercel.app/#/risk): saved XLM prices from three sources next to the bids on Stellar's exchange. [Resilience Lab](https://firebreak-stellar.vercel.app/#/resilience): a teaching model with made-up prices
- [contracts/firebreak-native](contracts/firebreak-native): an experiment in local tests only, a price source that gives no price when two feeds disagree. [Its limits](docs/RISK-AND-NATIVE.md#scope-and-rollout)
- [SECURITY.md](SECURITY.md): what our reviews found, and every limit. [CLAIMS.md](CLAIMS.md): each claim with its file. [CONTRIBUTING.md](CONTRIBUTING.md): where things are and how to test a change

MIT licence.
