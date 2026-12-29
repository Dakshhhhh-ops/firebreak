# Firebreak

**Firebreak is a lock that a lending pool on Blend's code puts in front of its loans: when a price is pushed, the check inside it refuses the loan, and no money leaves the pool.**

<picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/img/press-still.png"><img src="docs/img/press.gif" width="560" alt="Every price source lies, and two equal test pools get the same request. $98.57 is taken from the pool without a lock, and $0 from the pool with it. Afterwards both pay an honest loan of 5 XLM."></picture>

One press on our page, on Stellar's test network, 28 Dec 2026, at the earlier lock, which has the same rule for loans. Waiting sped up 8 times.

<!-- top:start (scripts/proof-table.ts) -->
Every price source lied, at two equal test pools in the same second: the pool that only compares its two sources [paid](https://stellar.expert/explorer/testnet/tx/7139586def1cd33dc9b9e6991872ff6e423422fae18d3cbbf07139ba12bc6841), the pool with lock v3 [refused](https://stellar.expert/explorer/testnet/tx/9fe30926188dca037cbe87bdf2382873708066a37224ad992839eb2ce94ed14e). A failed transaction here is the lock refusing (error #8); nothing moved.
<!-- top:end -->


**The first command, on real mainnet data, read-only:**

```sh
node eval/mainnet-replay/replay.ts
```

No key, no install, about five seconds, with Node 22.18 or newer. On real mainnet data, read-only, the lock's loan rule refuses all three loans of the 22 February 2026 attack, and since then it refused an honest price at 11 of 88,958 rounds (0.012%) of the feed that the two Blend pools that lend today read. [The replay](docs/MAINNET-REPLAY.md)

The earlier lock's exact code (`3e0ff529`) also ran against a copy of mainnet state at ledger 66249727, read-only, nothing sent: an honest loan passed and a false price was refused ([workflow](.github/workflows/mainnet-copy.yml), [run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52501220335)). This tests the earlier lock's code, not v3.

**Live badges, and where each comes from:**

- [![mainnet prices, read-only](https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2FDakshhhhh-ops%2Ffirebreak%2Fmainnet-replay-log%2Fbadge.json)](https://github.com/Dakshhhhh-ops/firebreak/tree/mainnet-replay-log) mainnet prices, read-only, read by a job every few hours
- [![attack log](https://raw.githubusercontent.com/Dakshhhhh-ops/firebreak/attack-log/badge.svg)](https://github.com/Dakshhhhh-ops/firebreak/tree/attack-log) attack log, read live from the test network
- [![Live count: thefts our test pool paid. With the lock, while every source lies](https://raw.githubusercontent.com/Dakshhhhh-ops/firebreak/worst-price-log/badge.svg)](https://github.com/Dakshhhhh-ops/firebreak/tree/worst-price-log) the full lie at our test pools, read live
- [![Live proof of the lock](https://raw.githubusercontent.com/Dakshhhhh-ops/firebreak/proof-live/badge.svg)](https://github.com/Dakshhhhh-ops/firebreak/tree/proof-live) the deployed code compared with the source, then robbed from the site by a robot
- [![planted bugs](https://github.com/Dakshhhhh-ops/firebreak/actions/workflows/planted-bugs.yml/badge.svg)](https://github.com/Dakshhhhh-ops/firebreak/actions/workflows/planted-bugs.yml) planted bugs that our tests must catch
- [![claims checked](https://github.com/Dakshhhhh-ops/firebreak/actions/workflows/record.yml/badge.svg)](https://github.com/Dakshhhhh-ops/firebreak/actions/workflows/record.yml) claims checked by verify.sh, every recorded transaction against the network

[![Try to steal from it](docs/img/button.svg)](https://firebreak-stellar.vercel.app/#/rob)

## Liquidations

Liquidators who fill and repay in one request go through, at any price, also while the lock refuses loans. A liquidator who keeps the debt goes through the lock. In a real crash it goes through only when every second source is fresh and agrees with the new price, and the debt taken over must still be covered at the worst recent prices. A pushed price that one source contradicts is still refused. Starting a liquidation is the pool's own call, so a false price can start one, as at every Blend pool. If every source lies together, the lock sees the same thing as a real crash. [In full](docs/MORE.md#liquidations)

## Limits

- **One owner key can switch all protection off.** [`give_back`](contracts/firebreak-door/src/lib.rs) asks for the owner's signature and nothing else, with no delay: protection is off at once. Use an account with several signers.
- **It is beaten by a lie that lasts 95 minutes,** and by two price sources that lie together from the start. With every price in the window false, lock v3 [paid](https://stellar.expert/explorer/testnet/tx/80aeaca816d2f586fcab50236c59a315d83f8a648f7f0c24bf8e7559e8c90f30). Then only the hourly ceiling is left.
- **In a crash, a liquidator who keeps the debt passes only if every second source is fresh and agrees.** Otherwise it is refused until the price settles ([`confirmed`](contracts/firebreak-door/src/lib.rs)). A Chainlink second source counts as missing there, so a pool whose second source is Chainlink keeps such a liquidator waiting.
- **The replay covers the loan rule,** the same in both locks, not v3's liquidation change. The rule was made after February was public, so February is not unseen data.
- **With EURC it refuses everybody:** our sample vault with the check, on a copy of the main network's real feeds. The check takes no second price older than ten minutes, and RedStone writes the EURC price only after it moves by a tenth of a percent or after half a day.
- **Unaudited, test network only. 0 outside users.** Both price sources in the proof above are ours.

**[More](docs/MORE.md):** every limit, what is new, who could take it first, more proof, how to run it, the switch, the emergency stop and the rest. Nothing was deleted. · [Judge guide](JUDGE.md)
