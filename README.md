# Firebreak

**Firebreak is a lock that a lending pool on Blend's code puts in front of its loans: when someone fakes a sudden price jump, the lock refuses the loan, and no money leaves the pool.**

**How:** the lock becomes the pool's admin and sets one Blend setting, `min_collateral`, so high that Blend itself refuses every loan, and every withdrawal of collateral while in debt, that doesn't come through the lock. For a request whose prices pass, the lock lowers it inside the same transaction and raises it again. Blend's code stays as it is, no bot has to watch, and the pool keeps its price feed ([the code](contracts/firebreak-door/src/lib.rs#L635-L708)).

**Who installs it:** first, a team about to open a pool on Blend's code, because the whole lock fits there and a pool keeps its price feed for good ([why that pool first](docs/FIRST-MARKET.md)).

**What anyone can use on the main network today, read-only, no owner needed:** the lock's price check on a Blend pool's real prices, as `npx firebreak-check` with the pool's address, as the MCP server `npx -y firebreak-mcp`, or [on our page](https://firebreak-stellar.vercel.app/#/price).

**Why not just use more price sources?** A pool that is already open can never change its feed. And a feed that takes the price two of three sources agree on follows them when two lie together, with no limit on the loss; the lock's hourly ceiling still sets one ([the comparison](docs/WHY-NOT-A-FEED.md)).

**Doesn't Reflector cap jumps now?** Since 22 December 2026 its code moves a price by at most 2% for each minute of the feed's timeframe, 10% a round on its 5-minute feeds ([the commit](https://github.com/reflector-network/reflector-node/commit/cb138a3)); we don't know if every feed has it. A false price that climbs at that pace was still paid at a pool without the lock after 10 to 20 minutes. The lock with an honest second price refused all 69 rounds; if both sources climb together it pays too, up to its hourly ceiling ([the test](eval/second-sources/README.md#a-feed-that-climbs-and-two-that-climb-together)).

<picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/img/press-still.png"><img src="docs/img/press.gif" width="560" alt="Every price source lies, and two equal test pools get the same request. $98.57 is taken from the pool without a lock, and $0 from the pool with it. Afterwards both pay an honest loan of 5 XLM."></picture>

▶ [The film](https://youtu.be/k7PmEADaBLE)

One press on our page, on Stellar's test network, 28 Dec 2026, with the earlier lock (the same loan rule as lock v3, the current version). Waiting sped up 8 times.

<!-- top:start (scripts/proof-table.ts) -->
Every price source lied to two equal test pools in the same second. The pool that only compares its two sources [paid](https://stellar.expert/explorer/testnet/tx/7139586def1cd33dc9b9e6991872ff6e423422fae18d3cbbf07139ba12bc6841); the pool with lock v3, the current version, [refused](https://stellar.expert/explorer/testnet/tx/9fe30926188dca037cbe87bdf2382873708066a37224ad992839eb2ce94ed14e). The lock refuses in one of two ways. A loan not covered at the worst recent price fails, and nothing moves (error #8, as here). A price that jumped, is too old or has no second source that agrees is refused inside a transaction that succeeds, answers `Refused` (`Abnormal`) and lends nothing.
<!-- top:end -->

**With a real price feed:** a new test pool on Blend's code and lock v3 both read Reflector's real test-network feed. The loan at our false second price was [refused](https://stellar.expert/explorer/testnet/tx/319e4f112d3af6e9f0b81e09f67cc1eb2b2fba0e6adca2816487f9bb7e166a90); honest loans before and after it were paid.

[![Try to steal from it](docs/img/button.svg)](https://firebreak-stellar.vercel.app/#/rob)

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

- **One owner key can switch the lock off or change its settings at once. A pool should make the owner a multisig.** No delay: [`give_back`](contracts/firebreak-door/src/lib.rs) hands the pool to any address, and `set_rule` changes a ceiling. No call changes the owner. On testnet a fresh copy of lock v3, not installed on any pool, belongs to a 2-of-3 multisig account: set_rule with one signature failed ([tx](https://stellar.expert/explorer/testnet/tx/1470847dccc740dc241e95a6c55ba043a4ee6632496e19170481f505236f31fb)) and with two passed ([tx](https://stellar.expert/explorer/testnet/tx/e44220c12ed28a66719ff2aed43c083640e611c9dd4edced3ff2076ebb5c744e)), and again in [a run on GitHub](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52816858405). An owner that wants a delay can make the owner a delay contract ([`contracts/owner-delay`](contracts/owner-delay/src/lib.rs)): every owner call of the lock can go through it after the delay, and freezing is at once; every other change, including any that lifts a freeze, waits the delay. A queued call never expires, so the admin cancels one it no longer wants; installing the lock waits too. On testnet another fresh copy of lock v3, not installed on any pool, is owned by one whose admin is a 2-of-3 multisig account, and a queued `set_rule` run at once failed ([tx](https://stellar.expert/explorer/testnet/tx/2b24540939436a6326574811cd342e3c3f3cb7fb5c2c3f7fbdd2fe4c24936e92)) and passed after the delay ([tx](https://stellar.expert/explorer/testnet/tx/4aa393cb31bdc0ed3fd58b1a59915f0fc54f60a9a5c3ab69ceca6c42c058d759)). On another fresh test pool a lock owned by it took the pool's admin role only through the delay: the install queued with one signature [failed](https://stellar.expert/explorer/testnet/tx/090de50325739cd752840fe1fe41cde68f7792cc82b58799fbd0564d09a7c4ae), run at once [failed](https://stellar.expert/explorer/testnet/tx/71471e9fa9221b4230e336b74f6df8f6015f90624656daefa3240d9687dc181f), after the delay [passed](https://stellar.expert/explorer/testnet/tx/84432af8dedbbbb644371db74f93bb265a100a63e33d53649c3f17833803b15d). There `freeze` with one signature [failed](https://stellar.expert/explorer/testnet/tx/fb581da8764f9bbd647ae06f8ab0c8da83e63006c35d1d4978e0fbd1a7acfd43), with two [passed](https://stellar.expert/explorer/testnet/tx/e01db0bbdcaf7d26845f731b232785cfbe30520f16d73028883a4dab38c4e084) and the pool read back as on ice, set by the admin; a looser status was [refused](https://stellar.expert/explorer/testnet/tx/f886c3eb77810931fb3b5b7a24d975c65c97e4036a5c9be11fc992ff36346124). On a second such pool a queued `give_back` run at once [failed](https://stellar.expert/explorer/testnet/tx/0bc26cac68c435ca82964ef59aab41bf1e073e5b06d6e77295fe391633c47fce) and after the delay [passed](https://stellar.expert/explorer/testnet/tx/f00b9c875bab3e979662295781a89b86e9eb6d3427ec4aee2a8dbfa8df4c3921), and the pool's admin became the multisig ([its accept](https://stellar.expert/explorer/testnet/tx/853a575267289c24fda5f330bcf5af72fcdf9029dc8df3a16d91a1ad01d8fe1e)). The delay is 300 s here, a test value; a real pool would pick hours or days. `node scripts/install-lock.ts --owner-delay <seconds>` installs it that way: on a fresh test pool the install ran [after the delay](https://stellar.expert/explorer/testnet/tx/da8b710d0567ae3cba02b5f1bc8166aec1444439e094e353b6687a76e70881a4); the policy engine's settings still change at once.
- **It is beaten by a lie that lasts 95 minutes,** and by two price sources that lie together from the start. With every price in the window false, lock v3 [paid](https://stellar.expert/explorer/testnet/tx/80aeaca816d2f586fcab50236c59a315d83f8a648f7f0c24bf8e7559e8c90f30). Then only the hourly ceiling is left.
- **At the two pools that lend today the lock checks new loans only:** their admin can only set the status, so it goes in through [the switch](docs/SWITCH.md), and collateral can still leave at a false price ([ADOPT](docs/ADOPT.md)).
- **In a crash, a liquidator who keeps the debt waits until the second sources agree** ([`confirmed`](contracts/firebreak-door/src/lib.rs)). A Chainlink second source counts as missing there, so a pool whose second source is Chainlink keeps such a liquidator waiting.
- **The replay covers the loan rule,** the same in both locks, not v3's liquidation change. The rule was made after February was public, so February is not unseen data.
- **The sample vault's ten-minute rule refuses everybody with EURC,** on a copy of the main network's real feeds: RedStone writes EURC only after it moves by a tenth of a percent, or after half a day. The lock's own [EURC policy](docs/SOURCES.md) is made for that source, and refused none of the real requests we replayed.
- **Unaudited, test network only. 0 outside users.** Both price sources in the proof above are ours.

**[More](docs/MORE.md):** every limit, what is new, more proof, how to run it, the switch and the emergency stop. · [Add it to your protocol](docs/INTEGRATE.md) · [Judge guide](JUDGE.md)
