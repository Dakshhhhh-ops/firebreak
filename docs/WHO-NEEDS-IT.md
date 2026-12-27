# Who needs it

No pool uses Firebreak, and nobody has asked us for it. This page holds what we found on the main network, who else writes about the same problem, and how February ended, each with its source.

## On the main network today

YieldBlox runs on Blend, a set of contracts for lending pools. On 27 December 2026 we read the whole history of the 15 opened pools we found on Blend and its forks. [Every pool and every change](../packages/census/demand/demand-2026-12-27.md).

**Two of the 15 lend today, and the door alone fits neither.** It needs the pool's full admin role. Both have an admin contract that can set the pool's status and can't hand the pool over. There a second small contract, [the switch](DOOR.md#a-pool-whose-admin-can-only-set-the-status), goes in between. New loans are then checked, but people already in debt can still take collateral out at a false price, and the limit per hour only slows that. We have recorded it on a test pool of our own that is built like Fixed v2.1. Nobody at either pool has agreed to it or asked for it.

**The door by itself is for new pools.** 10 of the 15 opened in 2026, 9 of them since 30 September, and two of those were replaced a day later. 8 of the 10 run a fork's own code, and we have tried the door on Blend's alone. 12 of the 15 have an admin with the full role, going by the functions of each admin contract, and new loans are off in all 12.

**One open pool is worth a look for the emergency stop:** Fixed v2.1, with $108.25M supplied and $23.91M borrowed on 27 December 2026, 15:20 UTC. It would take 4 of 7 signatures of an account that stellar.expert lists as the [YieldBlox DAO Security Council](https://stellar.expert/explorer/public/account/GBCAS7XIGDRZY4BMABJMGGW7J3YTITRRV5BTEMFQE5ZZSSVWHHX2ZSS4). They have not agreed to anything. One account holds 99.7% of the XLM there and owes 99.8% of the USDC debt. We found no bad price on the pool's feed in 13 months, so we recommend that they only watch. [More on Fixed v2.1](DETAILS.md#fixed-v21), [what it costs](INSTALL.md#what-it-costs), [why four owners would sign, and the best reason not to](WHY-SIGN.md).

[Price Guard](https://github.com/Plutoski/price-guard), another entry in this event, covers both cases in its own way: an emergency stop for open pools, which needs the full admin role too, and a guarded price feed for new ones. [How others compare](DETAILS.md#how-this-compares), and what they do better.

## How pools stop new loans today

Since 22 February 2026 new loans were switched off 17 times in those pools: 12 times by a pool's admin and 5 times by Blend's own rule, which looks at the pool's insurance fund and not at prices. 8 of the 17 were on pools that hold less than $1,000 today. We don't know why anyone did it, because the ledger doesn't say.

These are public sources that see the same need. **None of them asked for Firebreak or endorses it.**

| Who | What they wrote or did |
|---|---|
| Templar and Zenith, who each want to build Blend's next version | Templar [wrote](https://github.com/blend-capital/blend-contracts-v2/discussions/57#discussioncomment-17399018): "Per-reserve staleness, market-depth awareness, and borrow caps are exactly the controls that would have blunted YieldBlox." Those are limits on how old a price may be, on thin markets and on borrowing. Zenith [answered](https://github.com/blend-capital/blend-contracts-v2/discussions/57#discussioncomment-17408836) that its own proposal comes "with better circuit breakers for pool operators". The door adds the first and the third of those limits to a pool on today's code, the third one per hour |
| Templar again, whose code runs in 6 of the 15 pools | Its [emergency guide](https://github.com/Templar-Protocol/precept/blob/d819beb432d196b09b4410864fba408999cb8ae3/docs/emergency-runbooks/blend/02-blend-pool-admins.md) for whoever runs a Blend pool asks for a second way to sign, ready to freeze the pool "within minutes". About a wrong price it says: "Do not wait for confirmation." It has also written two emergency stops, `pool_pause_policy` and `oracle_tripper`, in its [release of 9 November 2026](https://github.com/Templar-Protocol/precept/releases/tag/v0.1.2). Each trusts one key, and neither looks at a price itself. The release calls both unaudited |
| The author of [blend-utils](https://github.com/ddombrowsky/blend-utils), tools for Blend pools | Added [a script marked EMERGENCY](https://github.com/ddombrowsky/blend-utils/blob/1017121fd9a570f76d6ec9a71556cd09ca9d0852/pool/pool-status/set-status.sh) on 22 December 2026. It prepares the freeze for the owners to sign |
| Blend's own manual | "[Pool status changes are the primary way that pools can respond to unforeseen risks.](https://github.com/blend-capital/docs-v2/blob/c6ed4348c8faf0b7b7bc41823a6d73f11cf6697e/pool-creators/pool-management.md)" |
| BLNT, which builds pools like Blend's | Its [draft guide](https://github.com/BLNT-Protocol/blnt-contracts-v3/blob/e4d32d2b3b4aaaf8012198c0e606707742228c0a/docs/POOL_DEPLOYMENT.md) says to test manipulated markets and "define monitoring and incident procedures before enabling borrowing" |
| Stellar Development Foundation | General advice on emergency pauses: "[build them, test them, and know who can pull the lever.](https://stellar.org/blog/ecosystem/stellar-defi-security-standards-and-best-practices)" |
| Stellar Community Fund | Awarded $120,000 to [Stellar Oracle Shield](https://communityfund.stellar.org/project/stellar-oracle-shield-by-sun-zu-lab-vh0), which watches price feeds |

<details><summary>The same need on other chains: Venus, Parallel, Aave</summary>

| Who | What they wrote or did |
|---|---|
| Venus, on BNB Chain | Has an automatic emergency stop. Thin trading in DAI tripped it by mistake again and again, so [a vote of July 2026](https://api.venus.io/governance/proposals/644) switched it off for DAI. The same vote pays a risk manager 105,000 USDC for three months. This is why we count false alarms |
| Parallel | [Voted](https://gov.parallel.best/t/pip-62-l-use-hypernative-for-real-time-protocol-security-monitoring/518) $42,500 for a year of automatic monitoring and pausing. The seller, Hypernative, wrote the proposal |
| Aave | Its emergency pause is held by [a 4-of-7 group](https://governance.aave.com/t/arfc-risk-stewards-cooldown-reduction-umbrella-pauser-role-reassignment/25068), the same number of signatures as at Fixed v2.1 |

</details>

We asked in public on 24 December 2026: [Reflector](https://github.com/reflector-network/reflector-node/issues/13), [the author of blend-utils](https://github.com/ddombrowsky/blend-utils/issues/4) and [BLNT](https://github.com/BLNT-Protocol/blnt-contracts-v3/issues/22). On 27 December 2026 we asked [on Blend's own board](https://github.com/blend-capital/blend-contracts-v2/discussions/69) what the door misses. By that evening nobody had answered.

## How February ended

On 27 February 2026, five days after the attack, one account sent 514 payments with the memo "YieldBlox Pool Remediation" to the people who had lent to YieldBlox: 59,619,554.85 XLM, 982,541.44 USDC and 13,323.03 EURC. [The list of payments](https://github.com/script3/yieldblox-incident-remediation) is public, and this adds them up from the main network again in a few seconds, with nothing to install:

```sh
node scripts/february-repaid.ts
```

The pool didn't pay for it. 59,329,560.1 XLM had reached that account the day before in [one payment](https://stellar.expert/explorer/public/tx/ea07a7f13e1d9f1fe11406dc7aeed41cc76d03b7943222c390225b005d94a4f5), from an account that stellar.expert's directory calls "SDF Product and Innovation Hot". SDF is the Stellar Development Foundation. No pool can count on that.
