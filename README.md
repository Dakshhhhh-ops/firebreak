# Firebreak

**Firebreak is a lock that a lending pool on Blend's code puts in front of its loans: when someone fakes a sudden price jump, the lock refuses the loan, and no money leaves the pool.**

Which code is the product, and which is evidence: [CORE.md](CORE.md).

> **For a pool's owner**
> - **What you get:** the lock refuses loans, and collateral withdrawals by accounts in debt, at a sudden false price (behind [the switch](docs/SWITCH.md), new loans only). Your pool's code stays Blend's.
> - **What it costs:** about 282 XLM a year and 8 transactions ([the bill](docs/ADOPT.md#what-it-costs-in-xlm)).
> - **What you give up:** apps and liquidator bots must send loans, and fills that keep the debt, to the lock. When the feed is late, the lock refuses every request that needs a price, so borrowing pauses: on real mainnet data, read-only, 0.19% of the time, longest 35.7 minutes ([the replay](docs/MAINNET-REPLAY.md)). Deposits and repayments still go straight to the pool ([which calls need the lock](docs/DOOR.md#how-it-works)).
> - **The setup we recommend:** a multisig as the owner, behind the owner delay, with a delay of a day or more ([ADOPT](docs/ADOPT.md#what-you-keep-and-how-to-take-it-out)).

**For judges, five ways in** (Stellar's test network, pretend money, no wallet):

- **Press one button:** ["Watch it stop a theft"](https://firebreak-stellar.vercel.app/#/overview), the site's first page.
- **Run one command:** in a clone, `npm ci --prefix packages/sdk` once, then `node demo.ts` (Node 22.18+). It takes about 74 s on testnet and ends "$98.57 taken without the lock, $0 with it" ([the last run](deployments/testnet-demo-run.json)).
- **Check every claim:** `node scripts/verify-claims.ts` reads each one back from the network and ends `N/N PASS`. Or press "Check all" on [the proof page](https://firebreak-stellar.vercel.app/#/proof).
- **What is real and what is ours:** [the short list](#what-is-real-and-what-is-ours).
- **The film:** ▶ [watch it on YouTube](https://youtu.be/k7PmEADaBLE).

| What we tested | What happened | Source |
|---|---|---|
| February's attack, on real mainnet data, read-only | The lock's loan rule refuses all three loans of the 22 February 2026 attack | [The replay](docs/MAINNET-REPLAY.md), `node eval/mainnet-replay/replay.ts` |
| What it costs honest users, same data | False refusals: an honest price at 11 of 88,958 rounds (0.012%). A late feed costs more: no fresh round for 14.18 hours, 0.19% of the time, and then the lock refuses every request that needs a price | [The replay](docs/MAINNET-REPLAY.md) |
| Honest loans that stayed open | Of 100 real loans that stayed open at the two pools that lend today, the worst-price rule refused 6 of the 94 that the hourly ceiling let through. The ceiling refused 6 others. Counted separately, not added | [CLAIMS.md](CLAIMS.md#real-loans), `eval/worst-price/results.json`, `eval/rehearsal/results.json` |
| A forward test: the rule was public first | 49 hours on live prices: 1,176 of 1,176 rounds, 6,468 prices judged, 0 alarms | [Result](eval/forward/RESULT.md), `node scripts/forward-score.ts` |
| A real outside feed | We made our test feed say XLM was worth ten times Reflector's price. The pool without the lock [paid](https://stellar.expert/explorer/testnet/tx/8cd8b1372381f4d269ab8814eb87117e47195452717a52f42146af938c67f821). Lock v3 [refused](https://stellar.expert/explorer/testnet/tx/24de0a79fa1850a3211397922f41d3d4325643ea81c0e2935e931f122c4e7ca6), because its second source, Reflector's real testnet feed, disagreed | [Record](deployments/testnet-independent-check.json) |
| Blend's own code | A pool made by Blend's own testnet factory, with lock v3 in front. It runs the same wasm as Blend's published code, and so does every Blend contract in our records: 82 rows, 67 contracts, none differs | [BLEND-HASHES](docs/BLEND-HASHES.md), `node scripts/blend-hashes.ts` |
| Borrowers in a false crash | We made the pools' own test feed say XLM fell 20%. Without the lock, a liquidator [took 48% of the borrower's XLM](https://stellar.expert/explorer/testnet/tx/23b82a1c943d68726f020e6db6e91b7aba5ee8b330188c5f35d6ad497238af9d). With it, the lock [refused](https://stellar.expert/explorer/testnet/tx/8a7a5a4c281897fd9889677ca405bec7fba08e21b4b6b8a2a3f6997c19dd8457) the liquidation and the borrower kept it all. So it partly protects borrowers ([what it doesn't stop](docs/MORE.md#borrowers-in-a-false-crash)) | [Record](deployments/testnet-borrower-crash.json) |

## What is real and what is ours

- **Real:** Blend's code (the same wasm hashes Blend publishes, [BLEND-HASHES](docs/BLEND-HASHES.md)); Reflector's testnet feed, in [one run](deployments/testnet-independent-check.json); real mainnet prices and February's real loans, read-only ([the replay](docs/MAINNET-REPLAY.md)).
- **Ours:** the test price feeds that lie in the theft demos, the test pools and the test money.
- Nobody outside the team uses it, and nobody has audited it.

## Who can use it, and whose permission it needs

| Who | What | Whose permission |
|---|---|---|
| Anyone | `npx firebreak-check <pool>`: would the lock refuse this pool's prices now? Read-only, on real mainnet data | Nobody's |
| Anyone, always on | The lender alarm: [the page](https://firebreak-stellar.vercel.app/#/alarm), or the `watch` command [built from this repo](packages/cli/README.md#lender-alarm) (not on npm yet). [examples/lender-alarm.yml](examples/lender-alarm.yml) runs it on GitHub Actions in your own repository. It only warns | Nobody's |
| Any wallet or app | [Checks the price before it sends a user's loan](https://firebreak-stellar.vercel.app/#/app) | Only the app's own |
| A pool's owner | [The lock](https://firebreak-stellar.vercel.app/#/rob) | The owner's |

Start alone today: check or watch any pool. Apps can protect their users without asking anyone. Pools get the full lock.

**Blend's own web app:** [examples/blend-ui](examples/blend-ui/README.md) is our patch to it. The changed app sends each request to the lock instead of the pool, reads the lock's answer, `Done` or `Refused`, and shows the reason below the form; everything it reads stays at the pool. It is our work, and nobody at Blend has reviewed it.

## Who would pay

A team opening a new pool on Blend's code, about 282 XLM a year ([the bill](docs/ADOPT.md#what-it-costs-in-xlm)), against one false price on 22 February 2026 that let an attacker borrow $10.87 million from one pool on Stellar ([what happened](docs/DETAILS.md#the-incident-22-feb-2026-utc)). We charge no fee, and no pool runs it yet. A new pool gets the whole lock. At the two pools that lend today it can check new loans only, and collateral can still leave at a false price ([why](docs/ADOPT.md)).

[What is working now](https://firebreak-stellar.vercel.app/#/status): every part's last result and how old it is, read live.

<picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/img/press-still.png"><img src="docs/img/press.gif" width="560" alt="Every price source lies, and two equal test pools get the same request. $98.57 is taken from the pool without a lock, and $0 from the pool with it. Afterwards both pay an honest loan of 5 XLM."></picture>

<!-- top:start (scripts/proof-table.ts) -->
Every price source lied to two equal test pools in the same second: the pool that only compares its two sources [paid](https://stellar.expert/explorer/testnet/tx/7139586def1cd33dc9b9e6991872ff6e423422fae18d3cbbf07139ba12bc6841), the pool with lock v3 [refused](https://stellar.expert/explorer/testnet/tx/9fe30926188dca037cbe87bdf2382873708066a37224ad992839eb2ce94ed14e). [Every transaction of that run](CLAIMS.md#the-lock).
<!-- top:end -->

How it works, the run with a real price feed, who pays, and Reflector's cap: [docs/MORE.md](docs/MORE.md#from-the-front-page).

Where it loses, and the hard questions: [JUDGE.md](JUDGE.md#hard-questions).

[![Try to steal from it](docs/img/button.svg)](https://firebreak-stellar.vercel.app/#/rob)

## How to run

On real prices from Stellar's main network, read-only:

```sh
node eval/mainnet-replay/replay.ts
```

The same rule in TypeScript, checked against the Rust by `packages/web/src/frozen.test.ts`. No key, no install, about a minute, Node 22.18+. No environment variables either. In the browser: [try to rob the test pool](https://firebreak-stellar.vercel.app/#/rob). The lock's price check, from npm: `npx firebreak-check XLM`. Building, tests and everything else: [AGENTS.md](AGENTS.md).

**Tested on data the rule wasn't built on:** the rule [was public first](eval/forward/RULE.md), then 49 hours on live prices: 1,176 of 1,176 rounds, 6,468 prices judged, 0 alarms ([result](eval/forward/RESULT.md); `node scripts/forward-score.ts`).

**On the test network:** lock v3 `CCQLTOYU4SFDXSCOEI7EHPMBRAY5NZRIIERUHCLP2JEYQNFUTNCPUE3Z` ([on stellar.expert](https://stellar.expert/explorer/testnet/contract/CCQLTOYU4SFDXSCOEI7EHPMBRAY5NZRIIERUHCLP2JEYQNFUTNCPUE3Z)), and [its pool](https://stellar.expert/explorer/testnet/contract/CCKJMFT6ACRIRYIYUN45OATE42KSKWNGKVJWLOPB2RQKP6YYX4LFVC5D).

The replay: The lock's loan rule refuses all three loans of the 22 February 2026 attack, and since then it refused an honest price at 11 of 88,958 rounds (0.012%) of the feed that the two Blend pools that lend today read. [The replay](docs/MAINNET-REPLAY.md)

Those two pools hold $105,250,645 of deposits at ledger 66250524, at Reflector's prices, read-only. [The data](packages/census/dollars/dollars-2026-12-29.json); rebuild the sum offline with `cd packages/census && npm install && npm run verify`.

Lock v3's exact code (`5b65c0b3`) also ran on a copy of mainnet state at ledger 66250751, read-only, nothing sent: honest loans and withdrawals passed; a false-price loan, and a withdrawal only a false price covers, were refused ([run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52515280334)).

**Live checks:**

- [![ci](https://github.com/Dakshhhhh-ops/firebreak/actions/workflows/ci.yml/badge.svg)](https://github.com/Dakshhhhh-ops/firebreak/actions/workflows/ci.yml) the tests
- [![kani](https://github.com/Dakshhhhh-ops/firebreak/actions/workflows/kani.yml/badge.svg)](https://github.com/Dakshhhhh-ops/firebreak/actions/workflows/kani.yml) the machine-checked proofs
- [Every part's last result](https://firebreak-stellar.vercel.app/#/status), and how old it is, read live

The jobs' public logs, each a branch: [attack-log](https://github.com/Dakshhhhh-ops/firebreak/tree/attack-log), [worst-price-log](https://github.com/Dakshhhhh-ops/firebreak/tree/worst-price-log), [mainnet-replay-log](https://github.com/Dakshhhhh-ops/firebreak/tree/mainnet-replay-log), [proof-live](https://github.com/Dakshhhhh-ops/firebreak/tree/proof-live), [test-count](https://github.com/Dakshhhhh-ops/firebreak/tree/test-count).

GitHub starts scheduled runs when it can, sometimes hours late, so a badge can lag behind: [every workflow](https://github.com/Dakshhhhh-ops/firebreak/actions).

## Liquidations

A liquidator repays a failing loan and takes its collateral. Liquidators who repay and finish in one request go through, at any price, also while the lock refuses loans. A liquidator who keeps the debt goes through the lock. In a crash it passes only when every second source is fresh and agrees, and its debt must be covered at the worst recent prices. A false price can still start a liquidation, as at every Blend pool; that is the pool's own call. [passed](https://stellar.expert/explorer/testnet/tx/464c1dddd8402351c988af5c8223292e7e419521a70ec54558f13d517eeda35f) · [refused](https://stellar.expert/explorer/testnet/tx/ee40b6a4e8abe42b5929747e313a377aac7e9ad42f3e54f990f9b8fa765684c7) · [in full](docs/MORE.md#liquidations)

## Risk: what the lock's owner can do

By default the owner is one key, and no call waits. With [`contracts/owner-delay`](contracts/owner-delay/src/lib.rs) as the owner, freezing is at once; every other change, including any that lifts a freeze, waits the delay. We recommend a multisig as the delay's admin and a delay of a day or more ([ADOPT](docs/ADOPT.md#what-you-keep-and-how-to-take-it-out)). Every call here takes only the owner's signature: a test for each in [owner.rs](contracts/firebreak-door/src/test/owner.rs) signs the call first as a stranger, which is refused, then as the owner alone (`mock_auths` for one signer, not `mock_all_auths`).

| Owner call of the lock | What it can do to depositors | Waits by default | Waits with the owner delay | Test that only the owner's signature works |
|---|---|---|---|---|
| `install` | Takes the pool's admin role and closes the pool to loans that skip the lock | No | Yes (`install_waits_the_delay_too`) | `install_takes_only_the_owners_signature` |
| `give_back(to)` | Hands the pool to any address and turns the lock off at once. Asks no price | No | Yes (`give_back_waits_too`) | `give_back_takes_only_the_owners_signature` |
| `set_rule` | Changes an asset's hourly ceiling and the price gap it allows. A high ceiling lets more leave in an hour at a false price | No | Yes (`a_change_runs_only_after_the_delay`) | `set_rule_takes_only_the_owners_signature` |
| `set_require_all_refs` | Makes the second-source check stricter or looser | No | Yes | `set_require_all_refs_takes_only_the_owners_signature` |
| `update_pool` | Changes Blend's pool settings, as the pool's admin can. While the lock is in, the pool stays closed to loans that skip it | No | Yes | `update_pool_takes_only_the_owners_signature` |
| `set_status` | Sets the pool's status: can stop new loans, or deposits too, or let them start again | No | Yes, except freezing (`freeze_runs_at_once`, `lifting_a_freeze_waits_the_delay`) | `set_status_takes_only_the_owners_signature` |
| `queue_set_reserve` | Queues a change to an asset's settings in the pool, such as how much it counts as collateral | No | Yes | `queue_set_reserve_takes_only_the_owners_signature` |
| `cancel_set_reserve` | Cancels such a queued change | No | Yes | `cancel_set_reserve_takes_only_the_owners_signature` |
| `set_emissions_config` | Changes how the pool's rewards are split between its assets | No | Yes | `set_emissions_config_takes_only_the_owners_signature` |

The rows that only say "Yes" are covered by `every_owner_call_waits_the_delay_and_then_runs`. In the owner delay, only its admin can queue or cancel (`only_the_admin_queues_and_cancels`), the delay's admin can't call the lock directly (`the_admin_cannot_call_the_lock_directly`), and a new admin waits the delay too (`set_admin_runs_only_after_the_delay`); all in [contracts/owner-delay/src/test.rs](contracts/owner-delay/src/test.rs). No call changes the lock's owner after the install.

## Limits

The four that matter most to a buyer:

- **It is beaten by a lie that lasts 95 minutes,** and by two price sources that lie together from the start. Then only the hourly ceiling is left.
- **At the two pools that lend today it goes in through [the switch](docs/SWITCH.md) and checks new loans only.** Collateral can still leave at a false price.
- **Apps and liquidator bots must call the lock and read `Refused`.** A refused request succeeds and lends nothing.
- **One owner key by default** can switch the lock off at once. Use a multisig and [the owner delay](#risk-what-the-locks-owner-can-do).

<details><summary>Every other limit</summary>

- **By default one owner key can switch the lock off or change its settings at once. A pool should make the owner a multisig, or a delay contract.** No call changes the owner. So `give_back` hands the pool back at once, and a lost owner key means the lock can never be changed or taken out.
- **With [`contracts/owner-delay`](contracts/owner-delay/src/lib.rs) as the owner, freezing is at once; every other change, including any that lifts a freeze, waits the delay**, and installing waits too. Its newest version also owns the policy engine and is its guardian, so the price rules wait too; a queued call expires after a grace the deployer picks (a week by default; nothing stops a deployer from picking a very long one), and a change of the delay's own admin waits too. On testnet, `node scripts/install-lock.ts --owner-delay <seconds>` installs it that way.
- **Tested on testnet** with a fresh lock v3 that belongs to a 2-of-3 multisig account, and with a delay contract whose admin is a 2-of-3 multisig account: one signature failed, two passed, a call run before the delay failed, and one run after its grace failed ([every transaction](CLAIMS.md), rows on the owner). The delay is 300 s here, a test value, and a minute in the newest run; we recommend a day or more ([ADOPT](docs/ADOPT.md)), and `install-lock.ts` has no default.
- **It is beaten by a lie that lasts 95 minutes,** and by two price sources that lie together from the start. With every price in the window false, lock v3 [paid](https://stellar.expert/explorer/testnet/tx/80aeaca816d2f586fcab50236c59a315d83f8a648f7f0c24bf8e7559e8c90f30). Then only the hourly ceiling is left.
- **At the two pools that lend today the lock checks new loans only:** their admin can only set the status, so it goes in through [the switch](docs/SWITCH.md), and collateral can still leave at a false price ([ADOPT](docs/ADOPT.md)).
- **Apps and liquidator bots must send their calls through the lock,** not straight to the pool; a liquidator who keeps the debt is refused there otherwise ([`examples/blend-ui`](examples/blend-ui), test `a_liquidator_who_keeps_the_debt_needs_the_door`).
- **Apps must read the answer, not only the transaction status.** A refused request succeeds, lends nothing and returns `Refused` with the reason ([INTEGRATE](docs/INTEGRATE.md), test `a_fill_is_judged_by_what_it_brings`).
- **A false crash can still cost a borrower.** A liquidator who repays the debt in the same request goes through at any price. And the auction a false price starts stays open after the price comes back: once the sources agree again, a fill through the lock passes (a dry run answered Done), at the true price, from a borrower who was healthy at that price ([Borrowers in a false crash](docs/MORE.md#borrowers-in-a-false-crash)).
- **In a crash, a liquidator who keeps the debt waits until the second sources agree** ([`confirmed`](contracts/firebreak-door/src/lib.rs)). A Chainlink second source counts as missing there, so a pool whose second source is Chainlink keeps such a liquidator waiting: `confirmed` reads Chainlink as no second source, so the answer stays `Abnormal` until the price settles. Loans are not affected, the loan check reads Chainlink. Today `confirmed` reads only [second sources](docs/SOURCES.md) that answer like Stellar's standard price feeds, such as RedStone's.
- **The replay covers the loan rule,** the same in both locks, not v3's liquidation change. The rule was made after February was public, so February is not unseen data.
- **The sample vault's ten-minute rule refuses everybody with EURC,** on a copy of the main network's real feeds: RedStone writes EURC only after it moves by a tenth of a percent, or after half a day. The lock's own [EURC policy](docs/SOURCES.md) is made for that source, and refused none of the real requests we replayed.
- **Unaudited, test network only. 0 outside users.** In the proof above both price sources are ours, our two test feeds on testnet; the read-only runs on real mainnet data read Reflector and RedStone.

</details>

**[More](docs/MORE.md):** every limit, what is new, more proof, how to run it, the switch and the emergency stop. · [Add it to your protocol](docs/INTEGRATE.md) · [Judge guide](JUDGE.md)
