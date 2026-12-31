# Firebreak

**Firebreak is a lock that a lending pool on Blend's code puts in front of its loans: when someone fakes a sudden price jump, the lock refuses the loan, and no money leaves the pool.**

**Check it in three minutes, on Stellar's test network, with pretend money and no wallet:**

1. **Watch it refuse:** [try to steal from the test pool](https://firebreak-stellar.vercel.app/#/rob). The pool without the lock pays, the pool with lock v3 refuses, and an honest loan goes through, each with its transaction.
2. **Check every claim:** on [the proof page](https://firebreak-stellar.vercel.app/#/proof), press "Check all". Your browser reads each claim back from the test network.
3. **One command:** in a clone, `node scripts/verify-claims.ts` (Node 22.18+). No install, no key. It ends in one line, `N/N PASS`, N being every claim it checks.

[What is working now](https://firebreak-stellar.vercel.app/#/status): every part's last result and how old it is, read live.

<picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/img/press-still.png"><img src="docs/img/press.gif" width="560" alt="Every price source lies, and two equal test pools get the same request. $98.57 is taken from the pool without a lock, and $0 from the pool with it. Afterwards both pay an honest loan of 5 XLM."></picture>

▶ [The film](https://youtu.be/k7PmEADaBLE)

One press on our page, on Stellar's test network, 28 Dec 2026, with the earlier lock (the same loan rule as lock v3, the current version). Waiting sped up 8 times.

<!-- top:start (scripts/proof-table.ts) -->
Every price source lied to two equal test pools in the same second. The pool that only compares its two sources [paid](https://stellar.expert/explorer/testnet/tx/7139586def1cd33dc9b9e6991872ff6e423422fae18d3cbbf07139ba12bc6841); the pool with lock v3, the current version, [refused](https://stellar.expert/explorer/testnet/tx/9fe30926188dca037cbe87bdf2382873708066a37224ad992839eb2ce94ed14e). The lock refuses in one of two ways. A loan not covered at the worst recent price fails, and nothing moves (error #8, as here). A price that jumped, is too old or has no second source that agrees is refused inside a transaction that succeeds, answers `Refused` (`Abnormal`) and lends nothing.
<!-- top:end -->

**With a real price feed:** a new test pool on Blend's code and lock v3 both read Reflector's real test-network feed. The loan at our false second price was [refused](https://stellar.expert/explorer/testnet/tx/319e4f112d3af6e9f0b81e09f67cc1eb2b2fba0e6adca2816487f9bb7e166a90); honest loans before and after it were paid.

[![Try to steal from it](docs/img/button.svg)](https://firebreak-stellar.vercel.app/#/rob)

**How:** the lock becomes the pool's admin and sets one Blend setting, `min_collateral`, so high that Blend itself refuses every loan, and every withdrawal of collateral while in debt, that doesn't come through the lock. For a request whose prices pass, the lock lowers it inside the same transaction and raises it again. Blend's code stays as it is, no bot has to watch, and the pool keeps its price feed ([the code](contracts/firebreak-door/src/lib.rs#L635-L708)).

**Who pays, and what:** the pool's owner, about 282 XLM a year for a pool like Fixed v2.1 ([the bill](docs/ADOPT.md#what-it-costs-in-xlm)), against [what one false price took](docs/DETAILS.md#the-incident-22-feb-2026-utc) from one pool on 22 February 2026. Step one is free: `npx firebreak-check` with the pool's address reads the pool on real mainnet data, read-only.

**Who installs it:** first, a team about to open a pool on Blend's code, because the whole lock fits there and a pool keeps its price feed for good ([why that pool first](docs/FIRST-MARKET.md)).

**What anyone can use on the main network today, read-only, no owner needed:** the lock's price check on a Blend pool's real prices, as `npx firebreak-check` with the pool's address, as the MCP server `npx -y firebreak-mcp`, or [on our page](https://firebreak-stellar.vercel.app/#/price).

**Why not just use more price sources?** A pool that is already open can never change its feed. And a feed that takes the price two of three sources agree on follows them when two lie together, with no limit on the loss; the lock's hourly ceiling still sets one ([the comparison](docs/WHY-NOT-A-FEED.md)).

**Doesn't Reflector cap jumps now?** Since 22 December 2026 its code moves a price by at most 2% for each minute of the feed's timeframe, 10% a round on its 5-minute feeds ([the commit](https://github.com/reflector-network/reflector-node/commit/cb138a3)); we don't know if every feed has it. A false price that climbs at that pace was still paid at a pool without the lock after 10 to 20 minutes. The lock with an honest second price refused all 69 rounds; if both sources climb together it pays too, up to its hourly ceiling ([the test](eval/second-sources/README.md#a-feed-that-climbs-and-two-that-climb-together)).

## How to run

On real prices from Stellar's main network, read-only:

```sh
node eval/mainnet-replay/replay.ts
```

No key, no install, about five seconds, Node 22.18+. No environment variables either. In the browser: [try to rob the test pool](https://firebreak-stellar.vercel.app/#/rob). The lock's price check, from npm: `npx firebreak-check XLM`. Building, tests and everything else: [AGENTS.md](AGENTS.md).

**On the test network:** lock v3 `CCQLTOYU4SFDXSCOEI7EHPMBRAY5NZRIIERUHCLP2JEYQNFUTNCPUE3Z` ([on stellar.expert](https://stellar.expert/explorer/testnet/contract/CCQLTOYU4SFDXSCOEI7EHPMBRAY5NZRIIERUHCLP2JEYQNFUTNCPUE3Z)), and [its pool](https://stellar.expert/explorer/testnet/contract/CCKJMFT6ACRIRYIYUN45OATE42KSKWNGKVJWLOPB2RQKP6YYX4LFVC5D).

The replay: The lock's loan rule refuses all three loans of the 22 February 2026 attack, and since then it refused an honest price at 11 of 88,958 rounds (0.012%) of the feed that the two Blend pools that lend today read. [The replay](docs/MAINNET-REPLAY.md)

Those two pools hold $105,250,645 of deposits at ledger 66250524, at Reflector's prices, read-only. [The data](packages/census/dollars/dollars-2026-12-29.json); rebuild the sum offline with `cd packages/census && npm install && npm run verify`.

Lock v3's exact code (`5b65c0b3`) also ran on a copy of mainnet state at ledger 66250751, read-only, nothing sent: honest loans and withdrawals passed; a false-price loan, and a withdrawal only a false price covers, were refused ([run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52515280334)).

**The same false price, stored N times:** the YieldBlox pool's setup paid at N=2, lock v3 at N=20 when both sources lie, and never with one honest source ([the table](JUDGE.md#the-same-false-price-stored-n-times)).

**Live checks, each read by a job, not typed by us:**

- [![replays real mainnet prices, read-only](https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2FDakshhhhh-ops%2Ffirebreak%2Fmainnet-replay-log%2Fbadge.json)](https://github.com/Dakshhhhh-ops/firebreak/tree/mainnet-replay-log) the loan rule on new main-network prices, read-only, every few hours
- [![robot keeps attacking the lock](https://raw.githubusercontent.com/Dakshhhhh-ops/firebreak/attack-log/badge.svg)](https://github.com/Dakshhhhh-ops/firebreak/tree/attack-log) the public attack log: our robot keeps attacking the test pool with the lock
- [![thefts paid when every source suddenly lies](https://raw.githubusercontent.com/Dakshhhhh-ops/firebreak/worst-price-log/badge.svg)](https://github.com/Dakshhhhh-ops/firebreak/tree/worst-price-log) thefts paid while every price source suddenly lies, at our test pools
- [![deployed lock matches its code](https://raw.githubusercontent.com/Dakshhhhh-ops/firebreak/proof-live/badge.svg)](https://github.com/Dakshhhhh-ops/firebreak/tree/proof-live) the deployed lock matches its source code, and a robot tries to rob it from the site
- [![counts the tests on main](https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2FDakshhhhh-ops%2Ffirebreak%2Ftest-count%2Fbadge.json)](https://github.com/Dakshhhhh-ops/firebreak/tree/test-count) the tests of `make test`, counted from the test programs by [`scripts/test-count.sh`](scripts/test-count.sh) on every push to main
- [![plants bugs, tests catch them](https://github.com/Dakshhhhh-ops/firebreak/actions/workflows/planted-bugs.yml/badge.svg)](https://github.com/Dakshhhhh-ops/firebreak/actions/workflows/planted-bugs.yml) bugs we plant on purpose, which our tests must catch
- [![checks every recorded transaction](https://github.com/Dakshhhhh-ops/firebreak/actions/workflows/record.yml/badge.svg)](https://github.com/Dakshhhhh-ops/firebreak/actions/workflows/record.yml) every recorded transaction checked against the network by `scripts/verify.sh`
- [![lines of contract code tested](https://github.com/Dakshhhhh-ops/firebreak/actions/workflows/coverage.yml/badge.svg)](https://github.com/Dakshhhhh-ops/firebreak/actions/workflows/coverage.yml) which lines of the contracts the tests reach; red when the lock's lines fall under the floor

GitHub starts scheduled runs when it can, sometimes hours late, so a badge can lag behind: [every workflow](https://github.com/Dakshhhhh-ops/firebreak/actions).

## Liquidations

A liquidator repays a failing loan and takes its collateral. Liquidators who repay and finish in one request go through, at any price, also while the lock refuses loans. A liquidator who keeps the debt goes through the lock. In a crash it passes only when every second source is fresh and agrees, and its debt must be covered at the worst recent prices. A false price can still start a liquidation, as at every Blend pool; that is the pool's own call. [passed](https://stellar.expert/explorer/testnet/tx/464c1dddd8402351c988af5c8223292e7e419521a70ec54558f13d517eeda35f) · [refused](https://stellar.expert/explorer/testnet/tx/ee40b6a4e8abe42b5929747e313a377aac7e9ad42f3e54f990f9b8fa765684c7) · [in full](docs/MORE.md#liquidations)

## Limits

- **One owner key can switch the lock off or change its settings at once. A pool should make the owner a multisig, or a delay contract.** No call changes the owner. With [`contracts/owner-delay`](contracts/owner-delay/src/lib.rs) as the owner, freezing is at once; every other change, including any that lifts a freeze, waits the delay, and installing waits too. In its newest version the delay also owns the policy engine, so the price rules wait too, and a queued call expires after a grace the deployer picks (a week by default; nothing stops a deployer from picking a very long one); the admin can still cancel it. Every engine change then waits too: the engine's guardian is the delay, so the one instant emergency step left is the delay's `freeze` on the pool. `node scripts/install-lock.ts --owner-delay <seconds>` installs it that way. Changing the delay's own admin waits the delay too: early it [failed](https://stellar.expert/explorer/testnet/tx/c8bf1ed55988f7578ae6e160b1d7e2ff528348295e8616a15778da58b77488ca), after the delay it [passed](https://stellar.expert/explorer/testnet/tx/02b983f1a28891816af2dd42ac513de9e5b3af0b251837b9b8c7abf6923ed3fa), and the old admin was then [refused](https://stellar.expert/explorer/testnet/tx/b4c85d9ae4790df61eab5bbe5c97939bff678d5b2e464df9b480fa45ef3cabd3). On a fresh test pool, with an admin that needs two of three signatures, a `set_policy` from the pool's old admin [failed](https://stellar.expert/explorer/testnet/tx/03b97e215d9ddb73164f9d62f3230ad0155d107237b3cbb9e66876417aeeda56), queued with one signature [failed](https://stellar.expert/explorer/testnet/tx/4eee2f84ecb389f9a7ade81e11fea3c9bca7d166afe6a324cd2e880cd303afdf), run at once [failed](https://stellar.expert/explorer/testnet/tx/50f3d0aad12a76387e7bd3d1ea86431eee2e7ace72a8d9c8b46b827fdcb1e73f), after the delay [passed](https://stellar.expert/explorer/testnet/tx/3ab92e6b5814d7f1c0433d8ed87eaf2a3551ab1dd460f9f4d2c0226d98b9a559), and after its grace [failed](https://stellar.expert/explorer/testnet/tx/862e217e5cfadb82cfec162c141d30bb6d32cec4816e1927e9d225a077f1b23e). Tested on testnet with a fresh lock v3 that belongs to a 2-of-3 multisig account, and with a delay contract whose admin is a 2-of-3 multisig account: one signature failed, two passed, and a call run before the delay failed ([every transaction](CLAIMS.md), rows on the owner). The delay is 300 s here, a test value, and a minute in the newest run; a real pool would pick hours or days.
- **It is beaten by a lie that lasts 95 minutes,** and by two price sources that lie together from the start. With every price in the window false, lock v3 [paid](https://stellar.expert/explorer/testnet/tx/80aeaca816d2f586fcab50236c59a315d83f8a648f7f0c24bf8e7559e8c90f30). Then only the hourly ceiling is left.
- **At the two pools that lend today the lock checks new loans only:** their admin can only set the status, so it goes in through [the switch](docs/SWITCH.md), and collateral can still leave at a false price ([ADOPT](docs/ADOPT.md)).
- **In a crash, a liquidator who keeps the debt waits until the second sources agree** ([`confirmed`](contracts/firebreak-door/src/lib.rs)). A Chainlink second source counts as missing there, so a pool whose second source is Chainlink keeps such a liquidator waiting: `confirmed` answers `NoSecondSource` for it. Loans are not affected, the loan check reads Chainlink. Today `confirmed` reads only [second sources](docs/SOURCES.md) that answer like Stellar's standard price feeds, such as RedStone's.
- **The replay covers the loan rule,** the same in both locks, not v3's liquidation change. The rule was made after February was public, so February is not unseen data.
- **The sample vault's ten-minute rule refuses everybody with EURC,** on a copy of the main network's real feeds: RedStone writes EURC only after it moves by a tenth of a percent, or after half a day. The lock's own [EURC policy](docs/SOURCES.md) is made for that source, and refused none of the real requests we replayed.
- **Unaudited, test network only. 0 outside users.** In the proof above both price sources are ours, our two test feeds on testnet; the read-only runs on real mainnet data read Reflector and RedStone.

**[More](docs/MORE.md):** every limit, what is new, more proof, how to run it, the switch and the emergency stop. · [Add it to your protocol](docs/INTEGRATE.md) · [Judge guide](JUDGE.md)
