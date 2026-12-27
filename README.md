<!-- headline:start. The next line is the title. A new one goes in only after what it says has run and is recorded. -->
# Firebreak: one attack, two lending pools. One paid, one refused
<!-- headline:end -->

**On 22 February 2026 the people who had lent money to YieldBlox paid for a false price.** YieldBlox is a lending pool on the Stellar network. An attacker borrowed about $10.87M from it against a token whose price was wrong. It took three loans in 217 seconds. New borrowing [stopped](https://stellar.expert/explorer/public/tx/e351d036a15a91b5de3d5d2f8717a82adfffe171ce147398c1d44a56ee3e4a88) 71 minutes after the last one. That night each XLM lent there (Stellar's own coin) [lost 52% of its value](https://stellarindex.io/incidents/2026-02-22-yieldblox-pool-oracle-exploit/). The team later promised full compensation.

**With Firebreak, a pool's owners decide in advance what counts as a false price.** When one appears, anyone can stop new loans, and a program on the network checks the price itself. People can still take their money out and pay loans back.

<!-- attack:start (scripts/proof-table.ts) -->
<picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/img/attack-still.svg"><img src="docs/img/attack.svg" width="700" alt="The same false price hits two equal lending pools. The pool without Firebreak pays loans of $14, $1,000, $9,857, together $10,871. The pool with Firebreak refuses all of them, so the attacker gets $0. The last loan is transaction 9ed51a0ab516cdcab4bdd5866bb63d1f0c1bcee579d6a3b329d9f9c9bc9d0356 on the pool without it and 7eecfccceec4747aa7c678b5982db4b9d4a8bd53d5387aaf336b0b172a93df33 on the pool with it."></picture>

| The attacker asks for | [Without Firebreak](https://stellar.expert/explorer/testnet/contract/CCC7Z6VA6NH3E2DLTZ3QXBPCESVRK7DLW2IOXVCWAZYGHVGYDOT7S7AR) | [With Firebreak](https://stellar.expert/explorer/testnet/contract/CD5JI5PTR3KWYQUCTBO5YEEGXHRWJXCCC3WIRPVCJ7TF3KNT7DHS23OX) |
|---|---|---|
| $14 | [paid](https://stellar.expert/explorer/testnet/tx/80fde77e1bd9299518078771cbe5a28395afbd337df75a39c6b752b42abf450a) | [refused](https://stellar.expert/explorer/testnet/tx/b760c0f1489ab338b9f8c4a41880d1d47f75f01d5528b1d19c3e7868cca4a02e) |
| $1,000 | [paid](https://stellar.expert/explorer/testnet/tx/d4288b61d4514a9b1254077c083aa204e5a1a9fcee9263e43d1da332a2bb8d61) | [refused](https://stellar.expert/explorer/testnet/tx/ef3f39f074881bf589eb4c4c81a2d5d994c14b80568a7f1f6af3de32af0528ec) |
| $9,857 | [paid](https://stellar.expert/explorer/testnet/tx/9ed51a0ab516cdcab4bdd5866bb63d1f0c1bcee579d6a3b329d9f9c9bc9d0356) | [refused](https://stellar.expert/explorer/testnet/tx/7eecfccceec4747aa7c678b5982db4b9d4a8bd53d5387aaf336b0b172a93df33) |
| **The attacker got** | **$10,871** | **$0** |
<!-- attack:end -->

Recorded on 24 December 2026 on Stellar's test network, where tokens are worth nothing, at 1/1000 of February's amounts. We set the price and sent the stop before the first loan. So this shows what the stop does, not who is faster.

**The strongest result: 20 of 20.** YieldBlox had a price check of its own. It refused the false price once, then let it through when it came again. We played that case 20 times. With only the check, the pool paid every time. With Firebreak added, it refused every time.

**On 912 real loans** that three mainnet pools gave from 17 to 27 December 2026, our rule would have refused 0. It could not judge 38 of them, because one pool's USDC price has no feed behind it. Those were quiet days. This is [our own recomputation](eval/real-loans/README.md), and no pool uses Firebreak.

**A live test** runs from 27 December 2026, 15:00 UTC, to 29 December 2026, 16:00 UTC. We published [the rule and the bar](eval/forward/RULE.md) before the first of its prices existed, and the prices go to [a public branch](https://github.com/Dakshhhhh-ops/firebreak/tree/live-log) as they come in. We expect no alarm, and that would prove little: only that the rule was fixed first and gave no false alarm in two days.

**The most important limit: 26 of 40.** Without such a check it is a race between the loan and the stop, and a prepared attacker won 26 of 40. [How to beat Firebreak](docs/HOW-TO-BEAT-FIREBREAK.md) lists every way we know. If you find another, [tell us](https://github.com/Dakshhhhh-ops/firebreak/issues/2). Nobody outside has audited it, and it runs on the test network only.

[![See both pools under attack](docs/img/button.svg)](https://firebreak-stellar.vercel.app/)

## On the main network today

YieldBlox runs on Blend, a set of contracts for lending pools. On 27 December 2026, 15:20 UTC we had read the 6 opened pools we found there. Going by who can sign, 5 could install Firebreak. Just 1 of those has borrowing on: Fixed v2.1, with $108.25M supplied and $23.91M borrowed. It would take 4 of its owners' 7 signatures. They have not agreed.

One account holds 99.7% of the XLM there and owes 99.8% of the USDC debt. We found no bad price on its feed in 13 months, so we recommend only watching. [More on Fixed v2.1](docs/DETAILS.md#fixed-v21), [all six pools](docs/DETAILS.md#all-six-opened-pools).

**What it would cost them:** 11 transactions to go in, 3 to get out, and about 184 XLM a year ($21) plus a computer for the bot. [How to install it, step by step](docs/INSTALL.md). [Why four owners would sign, and the best reason not to](docs/WHY-SIGN.md).

[Price Guard](https://github.com/Plutoski/price-guard), another brake for Blend pools, needs the pool's whole admin role, so it can't be installed there. [How others compare](docs/DETAILS.md#how-this-compares), and what they do better.

## Freezing a pool is still done by hand

To freeze a pool means to stop new loans. We read the whole history of the 15 opened pools we found on Blend and its forks. **Since April 2025 new loans were switched off 17 times:** 12 times by a pool's admin, and 5 times by Blend's own rule, which looks at the pool's insurance fund and not at prices. [Every change, with its transaction](packages/census/demand/demand-2026-12-27.md).

These are public sources that see the same need. **None of them asked for Firebreak or endorses it.**

| Who | What they wrote or did |
|---|---|
| The author of [blend-utils](https://github.com/ddombrowsky/blend-utils), tools for Blend pools | Added [a script marked EMERGENCY](https://github.com/ddombrowsky/blend-utils/blob/1017121fd9a570f76d6ec9a71556cd09ca9d0852/pool/pool-status/set-status.sh) on 22 December 2026. It prepares the freeze. Then the owners have to sign it |
| Blend's own manual | "[Pool status changes are the primary way that pools can respond to unforeseen risks.](https://github.com/blend-capital/docs-v2/blob/c6ed4348c8faf0b7b7bc41823a6d73f11cf6697e/pool-creators/pool-management.md)" |
| BLNT, which builds pools like Blend's | Its [draft guide](https://github.com/BLNT-Protocol/blnt-contracts-v3/blob/e4d32d2b3b4aaaf8012198c0e606707742228c0a/docs/POOL_DEPLOYMENT.md) says to test manipulated markets and "define monitoring and incident procedures before enabling borrowing" |
| Stellar Development Foundation | General advice on emergency pauses: "[build them, test them, and know who can pull the lever.](https://stellar.org/blog/ecosystem/stellar-defi-security-standards-and-best-practices)" |
| Stellar Community Fund | Awarded $120,000 to [Stellar Oracle Shield](https://communityfund.stellar.org/project/stellar-oracle-shield-by-sun-zu-lab-vh0), which watches price feeds. It is a competitor. Firebreak acts on the pool itself |
| Templar, on Stellar | Wrote [a rule](https://github.com/Templar-Protocol/precept/blob/1dfd032/smart-account-policies/pool-pause-policy/src/lib.rs) that lets one key stop new loans in a pool "and nothing else". It trusts the key and checks no price |
| Venus, on BNB Chain | Has an automatic brake. Thin trading in DAI tripped it by mistake again and again, so [a vote switched it off for DAI](https://github.com/VenusProtocol/vips/pull/736). The same vote pays a risk manager 105,000 USDC for three months. This is why we count false alarms |
| Parallel | [Voted](https://gov.parallel.best/t/pip-62-l-use-hypernative-for-real-time-protocol-security-monitoring/518) $42,500 for a year of automatic monitoring and pausing |
| Aave | Its emergency pause is held by [a 4-of-7 group](https://governance.aave.com/t/arfc-risk-stewards-cooldown-reduction-umbrella-pauser-role-reassignment/25068), the same number of signatures as at Fixed v2.1 |

## Who, at which moment, which command

These only read. We pasted each one into a fresh copy of this repository on 27 December 2026. You need Node 22.18 or newer, and Git Bash on Windows.

```sh
git clone https://github.com/Dakshhhhh-ops/firebreak && cd firebreak
```

| Who | When | What you see | Command |
|---|---|---|---|
| You lend money to Fixed v2.1 | A price looks odd | For each asset: `ok`, `would_stop` or `cannot_judge`. It warns and stops nothing | `curl https://firebreak-stellar.vercel.app/api/verdict` |
| You sign for a pool | Before you sign | Our hand-over, the stop and the way back, looked up on the test network: 776 ok, 0 failed | `bash scripts/verify.sh` |
| You run a pool, or a bot for one | You ask if a bot is fast enough | Every counted race again, the lost ones too | `npm ci --prefix packages/sdk && node scripts/race-report.ts` |
| You build an app on Blend | Before your app lends to a pool | The same answer as JSON. This address is YieldBlox. Put yours there | `curl "https://firebreak-stellar.vercel.app/api/verdict?pool=CCCCIQSDILITHMM7PBSLVDT5MISSY7R26MNZXCX4H7J5JQ5FPIYOGYFS"` |

## What is real, what is a stand-in, what is missing

| | What | Check it |
|---|---|---|
| **Real** | February's prices, loans and times | [Minute by minute](docs/DETAILS.md#the-incident-22-feb-2026-utc) |
| **Real** | The code of our test pools and of the owners' admin contract: the same bytes as on the main network | [Where the code is from](vendor/README.md) |
| **Real** | Every stop, refusal and race is a transaction on the test network, also the ones we lost | [Proof, step by step](docs/PROOF.md) |
| **Stand-in** | The prices in our tests. We write them ourselves | [Proof, step by step](docs/PROOF.md) |
| **Stand-in** | The people. We play lender, attacker and bot, and one person holds all seven owner keys | [How we test](docs/DETAILS.md#testnet) |
| **Stand-in** | The money. Test tokens are worth nothing, and test XLM stands for the token in February | [The two pools](docs/PROOF.md#two-pools-one-attack) |
| **Missing** | An audit by somebody outside | [Open risks](SECURITY.md) |
| **Missing** | Firebreak on the main network, and a pool that uses it | [All six pools](docs/DETAILS.md#all-six-opened-pools) |
| **Missing** | Pay for whoever sends the stop. The owners, or anybody else, have to run a bot | [The bot](docs/handoff/bot.md) |
| **Missing** | An alert seen to arrive in a real Discord or Telegram channel | [Alerts](docs/ALERTS.md) |

> [!NOTE]
> **Built for this event.** The first commit is from 15 December 2026, 22:51 UTC. [See every change since then](https://github.com/Dakshhhhh-ops/firebreak/compare/76d0d49...main). The event is [Stellar Hacks: Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit). Judges: [JUDGE.md](JUDGE.md) is a three-minute tour.

## How it works

1. **The owners hand over the switch** that turns borrowing on and off to a contract, the guardian. They can overrule it or take the switch back.
2. **They set a rule for each asset.** It starts in Shadow mode, which only records.
3. **Anyone calls `trigger`.** The contract compares the newest price with the middle one of the prices before it. If the jump is over the limit, new loans stop. If not, it refuses.
4. **Anyone calls `recover`** after 6 normal prices in a row and about 30 minutes. In unclear cases the owners decide.

[The longer version](docs/DETAILS.md#how-it-works), [the full rules](docs/SPEC.md).

## Newer parts

Added after the runs above. None of them changes the contracts on the test network.

- **[Risk page](https://firebreak-stellar.vercel.app/#/risk):** compares saved XLM prices from three sources with the bids on Stellar's exchange. [How it was made](docs/RISK-AND-NATIVE.md).
- **[Resilience Lab](https://firebreak-stellar.vercel.app/#/resilience):** a teaching model with made-up prices, for duplicate alarms, outages and loan timing. [Threats and answers](docs/RESILIENCE.md).
- **[Price source for new pools](contracts/firebreak-native):** an experiment, run in local tests only. It gives no price when two feeds disagree, so a new loan fails. Nobody can start a liquidation then either, and neither Reflector feed in our XLM snapshot fits it yet. [Its limits](docs/RISK-AND-NATIVE.md#scope-and-rollout).
- **For whoever runs the bot:** [operations guide](docs/OPERATIONS.md), [test checklist](docs/VERIFICATION.md).

## Read on

- [docs/PROOF.md](docs/PROOF.md): every main step with its transaction. [Recheck our claims in your browser](https://firebreak-stellar.vercel.app/#/proof)
- [docs/RACE.md](docs/RACE.md): the counted races, with their rules
- [eval/README.md](eval/README.md): the rule on ten months of real prices, false alarms and misses included
- [docs/DETAILS.md](docs/DETAILS.md): the longer explanations and all commands
- [SECURITY.md](SECURITY.md): what our reviews found, and every limit. [CLAIMS.md](CLAIMS.md): each claim with its file

MIT licence.
