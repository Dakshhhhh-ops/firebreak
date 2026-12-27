<!-- headline:start. The next line is the title. A new one goes in only after what it says has run and is recorded. -->
# Firebreak: one attack, two lending pools. One paid, one refused
<!-- headline:end -->

**Stellar testnet only · Unaudited**

[Try to rob both pools](https://firebreak-stellar.vercel.app/#/door) · [Replay February](https://firebreak-stellar.vercel.app/#/replay) · [Walk through the emergency stop](https://firebreak-stellar.vercel.app/#/overview/dry-run) · [Judge guide](JUDGE.md) · [Three-minute demo](docs/PRESENTATION.md)

**On 22 February 2026 the people who had lent money to YieldBlox paid for a false price.** YieldBlox is a lending pool on the Stellar network. An attacker borrowed about $10.87M from it against a token whose price was wrong. It took three loans in 217 seconds. New borrowing [stopped](https://stellar.expert/explorer/public/tx/e351d036a15a91b5de3d5d2f8717a82adfffe171ce147398c1d44a56ee3e4a88) 71 minutes after the last one. That night each XLM lent there (Stellar's own coin) [lost 52% of its value](https://stellarindex.io/incidents/2026-02-22-yieldblox-pool-oracle-exploit/). The team later promised full compensation.

**Firebreak checks the price inside the loan.** Whoever borrows leaves something valuable with the pool as security, the collateral. Our price door is a program that stands in front of a pool. Behind it nobody can borrow, or take collateral out while in debt, unless the prices are checked in the same transaction. If a price has jumped past the limit that the pool's owners set, or a second price source disagrees, the loan is refused. No person and no bot has to be awake for that. For pools that are already open there is [a second part](#two-parts), an emergency stop.

**Why not just a better price feed?** A Blend pool [can't change its feed](https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/config.rs) once it exists, and a feed has no say in how much money leaves. The door goes in front of the pool as it is, through a setting that every pool on Blend's current code already has. And if every price source is wrong at once, the owners' ceiling still limits how much may leave per hour.

<!-- attack:start (scripts/proof-table.ts) -->
<picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/img/attack-still.svg"><img src="docs/img/attack.svg" width="700" alt="The same false price hits two equal lending pools. Before it, both pay an honest loan of $10. At the false price the pool without Firebreak pays the attacker's loans of $14, $1,000, $9,857, together $10,871. The pool with Firebreak refuses all of them, so the attacker gets $0. The last loan is transaction 7cb6554f3ab2f31f27f3378c89fbd182155ca85638bf2f96f15398e70205e309 on the pool without it and 425c3fd02863e5c3148676905a820235a397314fece7658a1af2dd68955bfa5a on the pool with it."></picture>

| Who asks for how much | [Without Firebreak](https://stellar.expert/explorer/testnet/contract/CBCDUOKVKW2RNVHPNWWTGVQJRDKVGP24HKBSRNK2VUUOOG5GF3FMG4FZ) | [With Firebreak](https://stellar.expert/explorer/testnet/contract/CAD5KOWVNF6RXJMGJU3HROVABOEL7HOWVAXZTTUHD6FTGKHLMIV3YSG6) |
|---|---|---|
| An honest user, $10 at the normal price | [paid](https://stellar.expert/explorer/testnet/tx/538107747fa570ee313fcd6246f7fe3d36a06d4857105c976c5ff2e2ef76c4f1) | [paid](https://stellar.expert/explorer/testnet/tx/656fb00311e0d74af2c5b263e4ddc66b3ff6f33885ad1e39301bc4c88281565d) |
| The attacker, $14 at the false price | [paid](https://stellar.expert/explorer/testnet/tx/784d53c102e6ffb92578843ba4e79a889f74a088306a4c676fc031432bf0a66e) | [refused](https://stellar.expert/explorer/testnet/tx/5e33771f029351968783da2ee4971b1999f8c0613b1e386fc4f308223d888bd5) |
| The attacker, $1,000 at the false price | [paid](https://stellar.expert/explorer/testnet/tx/3be171ea08942b6b88ef27a8e9b8e89e035a803ae1f56ff4991fd61d6234fb13) | [refused](https://stellar.expert/explorer/testnet/tx/ec370485c6eaad90f0a0f4c2b4593ddd37f218585ae7dae3e3558d38e8e9e2e8) |
| The attacker, $9,857 at the false price | [paid](https://stellar.expert/explorer/testnet/tx/7cb6554f3ab2f31f27f3378c89fbd182155ca85638bf2f96f15398e70205e309) | [refused](https://stellar.expert/explorer/testnet/tx/425c3fd02863e5c3148676905a820235a397314fece7658a1af2dd68955bfa5a) |
| **The attacker got** | **$10,871** | **$0** |
| What still gets past the door: $9,857 for collateral worth $162, once its second price source is false too | not asked | **[paid](https://stellar.expert/explorer/testnet/tx/c874f444a6324f07c85da95ad97672d810b9728e1b673fceff9e76738e3f2959)** |

Recorded on 27 December 2026, 16:09 to 16:14 UTC, on Stellar's test network, where tokens are worth nothing, at 1/1000 of February's amounts. We [set the false price](https://stellar.expert/explorer/testnet/tx/9cf29635dcee94314ec076fe037d91ab5f9cf988d2f86983cf851476f0d32223). No bot was running, and nobody sent a stop. "Refused" is the door's own answer: the transaction went through and moved no money. Straight at the pool, past the door, the same loans failed ([1](https://stellar.expert/explorer/testnet/tx/3bc1689dd6c6906cc7e08c04ddb2b19daddac8272461f011b02ea407d1463505), [2](https://stellar.expert/explorer/testnet/tx/257c09572b6ac23abf68c679d6c1a488fe84303726566ae7a1134d5e3b152c55), [3](https://stellar.expert/explorer/testnet/tx/429fe710fa2a4e5b82103e7bc9b61c5ccec68994e60f19f570ae992dbbaca340)).
<!-- attack:end -->

[![Try to rob the pool yourself](docs/img/button.svg)](https://firebreak-stellar.vercel.app/#/door)

[![How many attacks the pool with the price door has paid so far: see the branch attack-log](https://raw.githubusercontent.com/Dakshhhhh-ops/firebreak/attack-log/badge.svg)](https://github.com/Dakshhhhh-ops/firebreak/tree/attack-log)

**The same attack, about every five minutes.** Until 12 January 2027 a program attacks two more pools like these in five ways, straight at the pool and through the door. Every round is written down, whoever wins. [The count so far](https://github.com/Dakshhhhh-ops/firebreak/tree/attack-log) is renewed about every 10 minutes. [How the log works](docs/ATTACK-LOG.md).

## Run it

You need Node 22.18 or newer, and Git Bash on Windows. No wallet and no key.

```sh
git clone https://github.com/Dakshhhhh-ops/firebreak && cd firebreak
bash scripts/try-door.sh
```

It makes new test wallets, attacks two equal pools in five ways and prints what each attack got. That takes a bit more than a minute. For the website on your own computer: `npm ci --prefix packages/web`, then `npm run dev --prefix packages/web`.

## Two parts

| | The price door | The emergency stop |
|---|---|---|
| For | New pools | Pools that are already open |
| When a price jumps past the limit | The loan is refused in the borrower's own transaction | New loans stop for everybody. Anyone can end that after 6 normal prices and about 30 minutes |
| Who has to act | Nobody | Anyone, usually a bot. A contract checks the price first |
| What the owners give it | The full admin role, the right to change every setting | The switch for new loans. They can overrule it |
| Taking your own money out | Prices have to pass, but only if you are in debt | Not touched |
| Tested with | The attacks above. Then 237,600 systematic and 874,770 random calls on Blend's own pool code, which [found no way past it](docs/DOOR-ATTACKS.md) | [Races](docs/RACE.md). A prepared attacker won **26 of 40**. Next to a price check like YieldBlox's, which refused the false price only once, the stop won **20 of 20** |
| What gets through | Two false price sources, or a slow climb, up to a ceiling per hour. Liquidations (the sale of loans that are no longer covered) go past it | Any loan that is faster |

Both compare the newest price with the middle one of those before it. **On 912 real loans** that three pools on the main network gave from 17 to 27 December 2026, this rule would have refused 0. It could not judge 38 of them, because one pool takes a fixed price for USDC. Those were quiet days, and this is [our own recomputation](eval/real-loans/README.md). **A live test** runs from 27 December 2026, 15:00 UTC, to 29 December 2026, 16:00 UTC, with [the rule](eval/forward/RULE.md) published first and [the prices](https://github.com/Dakshhhhh-ops/firebreak/tree/live-log) in public. We expect no alarm, which would prove little.

**The door's ceiling is a limit on what may leave per hour, whatever the prices say. It hits honest people too.** At 5% of what lenders had, it would have refused 45 of 264 real requests, 40 of them in one small pool. Anybody can use it up for little more than fees, and then new loans wait for an hour or two. The door doesn't protect the pool's insurance fund when that sells at a false price. Other apps can't borrow there until they call the door. For one that uses Blend's own toolkit, [two lines change](docs/DOOR.md#for-an-app). [All limits](docs/DOOR.md#limits).

**Nobody outside has audited Firebreak, it runs on the test network only, and no pool uses it.** Five checking tools made by other people have looked at this code, and every point they raised has [our answer in public](docs/OUTSIDE-CHECKS.md), also where they were right. GitHub built the four contracts from this code and signed the result, so [anybody can check](docs/OUTSIDE-CHECKS.md#check-that-the-contracts-were-built-from-this-code) that the contracts on the test network come from it.

[How to beat Firebreak](docs/HOW-TO-BEAT-FIREBREAK.md) lists every way we know. If you find another, [tell us](https://github.com/Dakshhhhh-ops/firebreak/issues/2).

## How the door works

It becomes the pool's admin and keeps one of Blend's settings, the least collateral that somebody in debt may have, at a number nobody can reach. So the pool itself refuses every new loan. For a request that comes through the door, it judges each price on two sources, lowers the number, passes the request on and raises the number again.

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

The owners can take the pool back with one call. [The door in full](docs/DOOR.md). For the stop: [how it works](docs/DETAILS.md#how-it-works), [the full rules](docs/SPEC.md).

## Emergency stop dry run

**A supplier wants to withdraw while someone else wants to borrow against an inflated price. Which transaction should the pool allow?**

[![Six recorded testnet steps. A normal trigger fails, Shadow records a spike, Active pauses loans, a loan fails, a supplier withdraws and borrowing reopens.](docs/img/dry-run.gif)](https://firebreak-stellar.vercel.app/#/overview/dry-run)

The walkthrough follows [recorded emergency stop transactions](docs/PROOF.md#the-emergency-stop-and-the-way-in-and-out) with staged prices. A loan that passed simulation before the stop failed after it. A supplier could still withdraw and a borrower could repay. An outside caller reopened borrowing after the required hold and clean prices. [Read the transcript and inspect each receipt](docs/PRESENTATION.md#six-steps-without-animation).

The site's dry run needs no wallet, no keys and, once it is loaded, no network. Use the arrow keys, swipe or select a step. Each ledger link opens its receipt on Stellar Expert.

## Who can use it

| If you are… | Start here | What you can decide |
|---|---|---|
| A pool owner or governance delegate | [Check a pool](https://firebreak-stellar.vercel.app/#/check) · [Try a policy](https://firebreak-stellar.vercel.app/#/policy) | Who can authorize a change? Which rules deserve a trial in Shadow mode, which records and stops nothing? |
| A risk operator | [Risk dashboard](https://firebreak-stellar.vercel.app/#/risk) · [Watcher runbook](docs/OPERATIONS.md) | Do prices and available bids support a loan? Has monitoring fallen behind? |
| A supplier or borrower | [Proof](https://firebreak-stellar.vercel.app/#/proof) · [Alerts](docs/ALERTS.md) | Which transactions were possible during the pause? |
| A Stellar developer | [Soroban contracts](contracts) · [SDK](packages/sdk) · [Native integration](docs/RISK-AND-NATIVE.md) | Can an existing pool use the emergency stop, or can a new pool check prices during the loan? |

**The same from a terminal,** in the folder you cloned above:

```sh
# You sign for a pool: our recorded runs of both parts, looked up on the test network
bash scripts/verify.sh

# You lend money to Fixed v2.1 and a price looks odd. This warns and stops nothing
curl https://firebreak-stellar.vercel.app/api/verdict

# You build an app on Blend: the same for any pool, before your app lends to it. This one is YieldBlox
curl "https://firebreak-stellar.vercel.app/api/verdict?pool=CCCCIQSDILITHMM7PBSLVDT5MISSY7R26MNZXCX4H7J5JQ5FPIYOGYFS"

# You run a bot, or think about it: every counted race again, the lost ones too
npm ci --prefix packages/sdk && node scripts/race-report.ts

# Your users borrow from a pool with the door: the same loans without it and with it, sent with Blend's own toolkit
(cd examples && npm ci && node borrow-through-the-door.ts)
```

The first one ends with "1131 ok, 0 failed". The second and third answer `ok`, `would_stop` or `cannot_judge` for each asset. Only the last one sends anything: test loans from a new wallet. We pasted each command into a fresh copy of this repository on 27 December 2026.

## On the main network today

YieldBlox runs on Blend, a set of contracts for lending pools. On 27 December 2026, 15:20 UTC we had read the 6 opened pools we found there. Going by who can sign, 5 could install the emergency stop. Just 1 of those has borrowing on: Fixed v2.1, with $108.25M supplied and $23.91M borrowed. It would take 4 of its owners' 7 signatures. They have not agreed.

One account holds 99.7% of the XLM there and owes 99.8% of the USDC debt. We found no bad price on its feed in 13 months, so we recommend only watching. It would cost them 11 transactions to go in, 3 to get out, and about 184 XLM a year ($21) plus a computer for the bot. [More on Fixed v2.1](docs/DETAILS.md#fixed-v21), [all six pools](docs/DETAILS.md#all-six-opened-pools), [how to install it](docs/INSTALL.md), [why four owners would sign, and the best reason not to](docs/WHY-SIGN.md).

**The door is for new pools.** Fixed v2.1 can't install it, and we found no large open pool that could. Of the 15 opened pools we found on Blend and its forks, 10 opened in 2026, 9 of them since 30 September, and two of those were replaced a day later. 8 of those 10 run a fork's own code, and we have tried the door on Blend's only. As far as we could read, 7 of the 15 have an admin with the full role, and new loans are off in all 7. [Every pool](packages/census/demand/demand-2026-12-27.md). [Price Guard](https://github.com/Plutoski/price-guard), another emergency stop for Blend pools, needs that role too. [How others compare](docs/DETAILS.md#how-this-compares), and what they do better.

## Freezing a pool is still done by hand

To freeze a pool means to stop new loans. We read the whole history of those 15 pools. **Since April 2025 new loans were switched off 17 times:** 12 times by a pool's admin, and 5 times by Blend's own rule, which looks at the pool's insurance fund and not at prices. [Every change, with its transaction](packages/census/demand/demand-2026-12-27.md). These are public sources that see the same need. **None of them asked for Firebreak or endorses it.**

| Who | What they wrote or did |
|---|---|
| Two teams that want to build Blend's next version | Templar [wrote](https://github.com/blend-capital/blend-contracts-v2/discussions/57#discussioncomment-17399018): "Per-reserve staleness, market-depth awareness, and borrow caps are exactly the controls that would have blunted YieldBlox." Those are limits on how old a price may be, on thin markets and on borrowing. Zenith, which published the code of Fixed v2.1's admin contract, [answered](https://github.com/blend-capital/blend-contracts-v2/discussions/57#discussioncomment-17408836) that its own proposal comes "with better circuit breakers for pool operators". The door adds the first and the third of those limits to a pool on today's code, the third one per hour |
| The author of [blend-utils](https://github.com/ddombrowsky/blend-utils), tools for Blend pools | Added [a script marked EMERGENCY](https://github.com/ddombrowsky/blend-utils/blob/1017121fd9a570f76d6ec9a71556cd09ca9d0852/pool/pool-status/set-status.sh) on 22 December 2026. It prepares the freeze for the owners to sign |
| Blend's own manual | "[Pool status changes are the primary way that pools can respond to unforeseen risks.](https://github.com/blend-capital/docs-v2/blob/c6ed4348c8faf0b7b7bc41823a6d73f11cf6697e/pool-creators/pool-management.md)" |
| BLNT, which builds pools like Blend's | Its [draft guide](https://github.com/BLNT-Protocol/blnt-contracts-v3/blob/e4d32d2b3b4aaaf8012198c0e606707742228c0a/docs/POOL_DEPLOYMENT.md) says to test manipulated markets and "define monitoring and incident procedures before enabling borrowing" |
| Stellar Development Foundation | General advice on emergency pauses: "[build them, test them, and know who can pull the lever.](https://stellar.org/blog/ecosystem/stellar-defi-security-standards-and-best-practices)" |
| Stellar Community Fund | Awarded $120,000 to [Stellar Oracle Shield](https://communityfund.stellar.org/project/stellar-oracle-shield-by-sun-zu-lab-vh0), a competitor that watches price feeds |
| Templar, on Stellar | Wrote [a rule](https://github.com/Templar-Protocol/precept/blob/1dfd032/smart-account-policies/pool-pause-policy/src/lib.rs) that lets one key stop new loans in a pool "and nothing else". It trusts the key and checks no price |

<details><summary>The same need on other chains: Venus, Parallel, Aave</summary>

| Who | What they wrote or did |
|---|---|
| Venus, on BNB Chain | Has an automatic emergency stop. Thin trading in DAI tripped it by mistake again and again, so [a vote switched it off for DAI](https://github.com/VenusProtocol/vips/pull/736). The same vote pays a risk manager 105,000 USDC for three months. This is why we count false alarms |
| Parallel | [Voted](https://gov.parallel.best/t/pip-62-l-use-hypernative-for-real-time-protocol-security-monitoring/518) $42,500 for a year of automatic monitoring and pausing |
| Aave | Its emergency pause is held by [a 4-of-7 group](https://governance.aave.com/t/arfc-risk-stewards-cooldown-reduction-umbrella-pauser-role-reassignment/25068), the same number of signatures as at Fixed v2.1 |

</details>

We asked three teams in public on 24 December 2026: [Reflector](https://github.com/reflector-network/reflector-node/issues/13), [the author of blend-utils](https://github.com/ddombrowsky/blend-utils/issues/4) and [BLNT](https://github.com/BLNT-Protocol/blnt-contracts-v3/issues/22). By 27 December 2026 nobody had answered. That day we also asked [on Blend's own board](https://github.com/blend-capital/blend-contracts-v2/discussions/69) what the door misses.

## The decisions behind the design

![The policy checks prices on-chain. Normal readings refuse the trigger, Shadow records a breach, and Active can pause borrowing through the guardian.](packages/web/public/decision.svg)

| Question we faced | What we built | Remaining limit |
|---|---|---|
| Can someone keep pressing the alarm? | The policy rejects unsupported triggers. Duplicates cannot restart the hold. Three openings in an hour flag review. | Sustained manipulation can prolong restrictions. [Try the Resilience Lab](https://firebreak-stellar.vercel.app/#/resilience). |
| What if the watcher misses the loan? | The [price door](docs/DOOR.md) checks prices inside the loan. The separate [Native adapter](contracts/firebreak-native) explores this through the oracle in local tests. | The deployed guardian still races a separate transaction. The price door needs full pool administration. |
| What if the watcher crashes? | [SQLite and reconciliation](crates/watcher/src/journal.rs) restore retained incident records. A heartbeat reports errors, progress and poll latency. | A separate monitor must detect missing heartbeats. Retained records omit some intermediate events. |
| What if two quotes agree but the market is thin? | [Recorded market evidence](docs/RISK-AND-NATIVE.md) compares two on-chain quotes, a separate exchange trade and Stellar bids. | The two on-chain quotes share a provider. The experimental depth reporter is trusted. |
| What if the old baseline is wrong? | A [local governance contract](contracts/firebreak-review) binds the decision to the original evidence hash. | Recording a decision cannot change the baseline or lift the hold. |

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
- [docs/PROOF.md](docs/PROOF.md): every main step with its transaction. [Recheck our claims in your browser](https://firebreak-stellar.vercel.app/#/proof)
- [docs/RACE.md](docs/RACE.md): the counted races. [eval/README.md](eval/README.md): the rule on ten months of real prices, false alarms and misses included
- [docs/DETAILS.md](docs/DETAILS.md): the longer explanations and all commands. For whoever runs the bot: [operations guide](docs/OPERATIONS.md), [test checklist](docs/VERIFICATION.md)
- [Risk page](https://firebreak-stellar.vercel.app/#/risk): saved XLM prices from three sources next to the bids on Stellar's exchange ([how it was made](docs/RISK-AND-NATIVE.md)). [Resilience Lab](https://firebreak-stellar.vercel.app/#/resilience): a teaching model with made-up prices ([threats and answers](docs/RESILIENCE.md))
- [contracts/firebreak-native](contracts/firebreak-native): an experiment in local tests only, a price source that gives no price when two feeds disagree. Then nobody can borrow, or start a liquidation. Neither Reflector feed in our XLM snapshot fits it yet. [Its limits](docs/RISK-AND-NATIVE.md#scope-and-rollout)
- [SECURITY.md](SECURITY.md): what our reviews found, and every limit. [CLAIMS.md](CLAIMS.md): each claim with its file

MIT licence.
