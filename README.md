# Firebreak

**Firebreak is a lock that a lending pool on Blend's code puts in front of its loans: when someone fakes a sudden price jump, the lock refuses the loan, and no money leaves the pool.**

Who would pay for it: a team opening a new pool on Blend's code, about 282 XLM a year ([the bill](docs/ADOPT.md#what-it-costs-in-xlm)), against one false price on 22 February 2026 that let an attacker borrow $10.87 million from one pool on Stellar ([what happened](docs/DETAILS.md#the-incident-22-feb-2026-utc)). We charge no fee, and no pool runs it yet. A new pool gets the whole lock. At the two pools that lend today it can check new loans only, and collateral can still leave at a false price ([why](docs/ADOPT.md)). The free first step: `npx firebreak-check` with the pool's address, read-only on real mainnet data.

**Check it in three minutes, on Stellar's test network, with pretend money and no wallet:**

1. **Watch it refuse:** [try to steal from the test pool](https://firebreak-stellar.vercel.app/#/rob). The pool without the lock pays, the pool with lock v3 refuses, and an honest loan goes through, each with its transaction.
2. **Check every claim:** on [the proof page](https://firebreak-stellar.vercel.app/#/proof), press "Check all". Your browser reads each claim back from the test network.
3. **One command:** in a clone, `node scripts/verify-claims.ts` (Node 22.18+). No install, no key. It ends in one line, `N/N PASS`, N being every claim it checks.

[What is working now](https://firebreak-stellar.vercel.app/#/status): every part's last result and how old it is, read live.

<picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/img/press-still.png"><img src="docs/img/press.gif" width="560" alt="Every price source lies, and two equal test pools get the same request. $98.57 is taken from the pool without a lock, and $0 from the pool with it. Afterwards both pay an honest loan of 5 XLM."></picture>

▶ [The film](https://youtu.be/k7PmEADaBLE)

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

**Live checks, each read by a job, not typed by us:**

- [![replays real mainnet prices, read-only](https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2FDakshhhhh-ops%2Ffirebreak%2Fmainnet-replay-log%2Fbadge.json)](https://github.com/Dakshhhhh-ops/firebreak/tree/mainnet-replay-log) the loan rule on new main-network prices, read-only, every few hours
- [![robot keeps attacking the lock](https://raw.githubusercontent.com/Dakshhhhh-ops/firebreak/attack-log/badge.svg)](https://github.com/Dakshhhhh-ops/firebreak/tree/attack-log) the public attack log: our robot keeps attacking the test pool with the lock
- [![thefts paid when every source suddenly lies](https://raw.githubusercontent.com/Dakshhhhh-ops/firebreak/worst-price-log/badge.svg)](https://github.com/Dakshhhhh-ops/firebreak/tree/worst-price-log) thefts paid while every price source suddenly lies, at our test pools
- [![deployed lock matches its code](https://raw.githubusercontent.com/Dakshhhhh-ops/firebreak/proof-live/badge.svg)](https://github.com/Dakshhhhh-ops/firebreak/tree/proof-live) the deployed lock matches its source code, and a robot tries to rob it from the site
- [![counts the tests on main](https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2FDakshhhhh-ops%2Ffirebreak%2Ftest-count%2Fbadge.json)](https://github.com/Dakshhhhh-ops/firebreak/tree/test-count) the tests of `make test`, counted from the test programs by [`scripts/test-count.sh`](scripts/test-count.sh) on every push to main
- [![plants bugs, tests catch them](https://github.com/Dakshhhhh-ops/firebreak/actions/workflows/evidence-planted-bugs.yml/badge.svg)](https://github.com/Dakshhhhh-ops/firebreak/actions/workflows/evidence-planted-bugs.yml) bugs we plant on purpose, which our tests must catch
- [![checks every recorded transaction](https://github.com/Dakshhhhh-ops/firebreak/actions/workflows/evidence-record.yml/badge.svg)](https://github.com/Dakshhhhh-ops/firebreak/actions/workflows/evidence-record.yml) every recorded transaction checked against the network by `scripts/verify.sh`
- [![lines of contract code tested](https://github.com/Dakshhhhh-ops/firebreak/actions/workflows/evidence-coverage.yml/badge.svg)](https://github.com/Dakshhhhh-ops/firebreak/actions/workflows/evidence-coverage.yml) which lines of the contracts the tests reach; red when the lock's lines fall under the floor

GitHub starts scheduled runs when it can, sometimes hours late, so a badge can lag behind: [every workflow](https://github.com/Dakshhhhh-ops/firebreak/actions).

## Liquidations

A liquidator repays a failing loan and takes its collateral. Liquidators who repay and finish in one request go through, at any price, also while the lock refuses loans. A liquidator who keeps the debt goes through the lock. In a crash it passes only when every second source is fresh and agrees, and its debt must be covered at the worst recent prices. A false price can still start a liquidation, as at every Blend pool; that is the pool's own call. [passed](https://stellar.expert/explorer/testnet/tx/464c1dddd8402351c988af5c8223292e7e419521a70ec54558f13d517eeda35f) · [refused](https://stellar.expert/explorer/testnet/tx/ee40b6a4e8abe42b5929747e313a377aac7e9ad42f3e54f990f9b8fa765684c7) · [in full](docs/MORE.md#liquidations)

## Limits

- **By default one owner key can switch the lock off or change its settings at once. A pool should make the owner a multisig, or a delay contract.** No call changes the owner. So `give_back` hands the pool back at once, and a lost owner key means the lock can never be changed or taken out.
- **With [`contracts/owner-delay`](contracts/owner-delay/src/lib.rs) as the owner, freezing is at once; every other change, including any that lifts a freeze, waits the delay**, and installing waits too. Its newest version also owns the policy engine and is its guardian, so the price rules wait too; a queued call expires after a grace the deployer picks (a week by default; nothing stops a deployer from picking a very long one), and a change of the delay's own admin waits too. On testnet, `node scripts/install-lock.ts --owner-delay <seconds>` installs it that way.
- **Tested on testnet** with a fresh lock v3 that belongs to a 2-of-3 multisig account, and with a delay contract whose admin is a 2-of-3 multisig account: one signature failed, two passed, a call run before the delay failed, and one run after its grace failed ([every transaction](CLAIMS.md), rows on the owner). The delay is 300 s here, a test value, and a minute in the newest run; we recommend a day or more ([ADOPT](docs/ADOPT.md)), and `install-lock.ts` has no default.
- **It is beaten by a lie that lasts 95 minutes,** and by two price sources that lie together from the start. With every price in the window false, lock v3 [paid](https://stellar.expert/explorer/testnet/tx/80aeaca816d2f586fcab50236c59a315d83f8a648f7f0c24bf8e7559e8c90f30). Then only the hourly ceiling is left.
- **At the two pools that lend today the lock checks new loans only:** their admin can only set the status, so it goes in through [the switch](docs/SWITCH.md), and collateral can still leave at a false price ([ADOPT](docs/ADOPT.md)).
- **Apps and liquidator bots must send their calls through the lock,** not straight to the pool; a liquidator who keeps the debt is refused there otherwise ([`examples/blend-ui`](examples/blend-ui), test `a_liquidator_who_keeps_the_debt_needs_the_door`).
- **In a crash, a liquidator who keeps the debt waits until the second sources agree** ([`confirmed`](contracts/firebreak-door/src/lib.rs)). A Chainlink second source counts as missing there, so a pool whose second source is Chainlink keeps such a liquidator waiting: `confirmed` reads Chainlink as no second source, so the answer stays `Abnormal` until the price settles. Loans are not affected, the loan check reads Chainlink. Today `confirmed` reads only [second sources](docs/SOURCES.md) that answer like Stellar's standard price feeds, such as RedStone's.
- **The replay covers the loan rule,** the same in both locks, not v3's liquidation change. The rule was made after February was public, so February is not unseen data.
- **The sample vault's ten-minute rule refuses everybody with EURC,** on a copy of the main network's real feeds: RedStone writes EURC only after it moves by a tenth of a percent, or after half a day. The lock's own [EURC policy](docs/SOURCES.md) is made for that source, and refused none of the real requests we replayed.
- **Unaudited, test network only. 0 outside users.** In the proof above both price sources are ours, our two test feeds on testnet; the read-only runs on real mainnet data read Reflector and RedStone.

**[More](docs/MORE.md):** every limit, what is new, more proof, how to run it, the switch and the emergency stop. · [Add it to your protocol](docs/INTEGRATE.md) · [Judge guide](JUDGE.md)
