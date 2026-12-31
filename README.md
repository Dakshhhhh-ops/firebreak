# Firebreak

**Firebreak is a lock that a lending pool on Blend's code puts in front of its loans: when someone fakes a sudden price jump, the lock refuses the loan, and no money leaves the pool.**

Which code is the product, and which is evidence: [CORE.md](CORE.md).

> **For a pool's owner**
> - **What you get:** at a sudden false price, loans and collateral leaving accounts in debt are refused ([the switch](docs/SWITCH.md): new loans only). Your pool's code stays Blend's.
> - **What it costs:** about 282 XLM a year and 8 transactions ([the bill](docs/ADOPT.md#what-it-costs-in-xlm)).
> - **What you give up:** some honest loans. Of 100 real loans that stayed open at the two pools that lend today, the worst-price rule refused 6 of the 94 that the hourly ceiling let through. The ceiling refused 6 others ([real loans](CLAIMS.md#real-loans), `eval/worst-price/results.json`, `eval/rehearsal/results.json`). On real mainnet data, read-only: an honest price at 11 of 88,958 rounds (0.012%), and a late feed pauses borrowing 0.19% of the time, longest 35.7 minutes ([the replay](docs/MAINNET-REPLAY.md)). Apps and bots must borrow through the lock ([which calls](docs/DOOR.md#how-it-works)).
> - **The setup we recommend:** a multisig as owner, behind the owner delay of a day or more ([ADOPT](docs/ADOPT.md#what-you-keep-and-how-to-take-it-out)). Consider strict mode (`set_require_all_refs`): it refuses more honest loans when a feed is slow.
>
> **Words**
> - **lock:** our contract in front of a pool's loans; it judges the price first.
> - **lock v3:** the lock's current version, on the test network.
> - **the switch:** goes between the lock and a pool whose owners can only set its status; it checks new loans only.
> - **hourly ceiling:** the most of each asset that may leave in any hour, set by the owner.
> - **second source:** another price feed the lock compares the pool's price with.
> - **`Refused`:** the lock's no. The request succeeds and lends nothing.

**Who installs this first:** A team opening a new pool on Blend's code ([why](docs/ADOPT.md#who-installs-this-first-and-why)). Anyone can check or watch a pool without asking ([the table](#who-can-use-it-and-whose-permission-it-needs)).

**For judges, four ways in** (Stellar's test network, pretend money, no wallet):

- **Press one button:** ["Watch it stop a theft"](https://firebreak-stellar.vercel.app/#/overview), the site's first page.
- **Run one command:** in a clone, `npm ci --prefix packages/sdk`, then `node demo.ts` (Node 22.18+). It takes about 74 s on testnet and ends "$98.57 taken without the lock, $0 with it" ([the last run](deployments/testnet-demo-run.json)).
- **Check every claim:** `node scripts/verify-claims.ts` reads each one back from the network and ends `N/N PASS`. Or press "Check all" on [the proof page](https://firebreak-stellar.vercel.app/#/proof).
- **The film:** ▶ [watch it on YouTube](https://youtu.be/k7PmEADaBLE).

| What we tested | What happened | Source |
|---|---|---|
| February's attack, on real mainnet data, read-only | The lock's loan rule refuses all three loans of the 22 February 2026 attack | [The replay](docs/MAINNET-REPLAY.md), `node eval/mainnet-replay/replay.ts` |
| What it costs honest users, same data | False refusals: an honest price at 11 of 88,958 rounds (0.012%). Late feeds cost more: no fresh round for 14.18 hours, 0.19% of the time, and then every request that needs a price is refused | [The replay](docs/MAINNET-REPLAY.md) |
| A forward test: the rule was public first | 49 hours on live prices: 1,176 of 1,176 rounds, 6,468 prices judged, 0 alarms | [Result](eval/forward/RESULT.md), `node scripts/forward-score.ts` |
| A real outside feed | We made our test feed say XLM was worth ten times Reflector's price. The pool without the lock [paid](https://stellar.expert/explorer/testnet/tx/8cd8b1372381f4d269ab8814eb87117e47195452717a52f42146af938c67f821). Lock v3 [refused](https://stellar.expert/explorer/testnet/tx/24de0a79fa1850a3211397922f41d3d4325643ea81c0e2935e931f122c4e7ca6), because its second source, Reflector's real testnet feed, disagreed | [Record](deployments/testnet-independent-check.json) |
| Blend's own code | A pool made by Blend's own testnet factory, with lock v3 in front. It runs the same wasm as Blend's published code, and so does every Blend contract in our records: 82 rows, 67 contracts, none differs | [BLEND-HASHES](docs/BLEND-HASHES.md), `node scripts/blend-hashes.ts` |
| Borrowers in a false crash | Two pools from our copy of Blend's factory (`CAUSQM3G…`). We made the pools' own test feed say XLM fell 20%. Without the lock, a liquidator [took 48% of the borrower's XLM](https://stellar.expert/explorer/testnet/tx/23b82a1c943d68726f020e6db6e91b7aba5ee8b330188c5f35d6ad497238af9d). With it, the lock [refused](https://stellar.expert/explorer/testnet/tx/8a7a5a4c281897fd9889677ca405bec7fba08e21b4b6b8a2a3f6997c19dd8457) the liquidation and the borrower kept it all. So it partly protects borrowers ([what it doesn't stop](docs/MORE.md#borrowers-in-a-false-crash)) | [Record](deployments/testnet-borrower-crash.json) |

## What is real and what is ours

- **Real:** Blend's code (the same wasm hashes Blend publishes, [BLEND-HASHES](docs/BLEND-HASHES.md)); Reflector's testnet feed, read through our adapter contract (`CCVN7DBW…`, [the translator](deployments/testnet-reflector.json)), in [one run](deployments/testnet-independent-check.json); real mainnet prices and February's real loans, read-only ([the replay](docs/MAINNET-REPLAY.md)).
- **Ours:** the test price feeds that lie in the theft demos, the test pools and the test money.
- Nobody outside the team uses it, and nobody has audited it.

## Who can use it, and whose permission it needs

| Who | What | Whose permission |
|---|---|---|
| Anyone | `npx firebreak-check <pool>`: would the lock refuse this pool's prices now? Read-only, on real mainnet data | Nobody's |
| Anyone, always on | The lender alarm, which only warns: [the page](https://firebreak-stellar.vercel.app/#/alarm), `npx firebreak-check watch <pool>` ([how](packages/cli/README.md#lender-alarm)), or [on GitHub Actions](examples/lender-alarm.yml) | Nobody's |
| Any wallet or app | [Checks the price before it sends a user's loan](https://firebreak-stellar.vercel.app/#/app) | Only the app's own |
| A pool's owner | [The lock](https://firebreak-stellar.vercel.app/#/rob) | The owner's |

<!-- top:start (scripts/proof-table.ts) -->
Every price source lied to two equal test pools in the same second: the pool that only compares its two sources [paid](https://stellar.expert/explorer/testnet/tx/7139586def1cd33dc9b9e6991872ff6e423422fae18d3cbbf07139ba12bc6841), the pool with lock v3 [refused](https://stellar.expert/explorer/testnet/tx/9fe30926188dca037cbe87bdf2382873708066a37224ad992839eb2ce94ed14e). [Every transaction of that run](CLAIMS.md#the-lock).
<!-- top:end -->

## How to run

In a clone, Node 22.18 or newer:

```sh
npm ci --prefix packages/sdk
node demo.ts                                        # the theft and the refusal, on testnet
cargo test --locked -p firebreak-door -p firebreak-owner-delay   # the lock's and the owner delay's tests
node eval/mainnet-replay/replay.ts                  # the rule on real mainnet prices, read-only, no key
```

The demo shares its test pools, and anyone can move their prices. If it says "Somebody else is using the pools", wait a few minutes and run it again, or press the button on the site's first page.

**On the test network:** lock v3 `CCQLTOYU4SFDXSCOEI7EHPMBRAY5NZRIIERUHCLP2JEYQNFUTNCPUE3Z` ([on stellar.expert](https://stellar.expert/explorer/testnet/contract/CCQLTOYU4SFDXSCOEI7EHPMBRAY5NZRIIERUHCLP2JEYQNFUTNCPUE3Z)), and [its pool](https://stellar.expert/explorer/testnet/contract/CCKJMFT6ACRIRYIYUN45OATE42KSKWNGKVJWLOPB2RQKP6YYX4LFVC5D). Building: [AGENTS.md](AGENTS.md); more ways to run it: [MORE.md](docs/MORE.md#from-the-readme).

## Limits

- **It is beaten by a lie that lasts 95 minutes,** and by two price sources lying together from the start. Then only the hourly ceiling is left.
- **At the two pools that lend today it goes in through [the switch](docs/SWITCH.md) and checks new loans only.** Collateral can still leave at a false price.
- **Apps and liquidator bots must call the lock and read `Refused`.** The SDK's `lockDone` throws `RefusedError` on it ([the pattern](examples/borrow-through-the-door.ts)).
- **Whoever owns the lock can switch it off.** Use a multisig behind the owner delay ([what the owner can do](JUDGE.md#what-the-locks-owner-can-do)). Only `install-lock.ts` refuses a real run without `--owner-delay`; calling the contract directly, one key can own it with no delay.
- **One agreeing second source is enough to pass the check.** Strict mode, `set_require_all_refs`, makes every second source count, but refuses more honest loans when a feed is slow ([the limit](CLAIMS.md#the-lock)).

The hard questions: [JUDGE-MORE.md](docs/JUDGE-MORE.md#hard-questions).

**[More](docs/MORE.md):** [every limit](docs/MORE.md#every-other-limit), what is new, more proof, how to run it, the switch and the emergency stop. · [Add it to your protocol](docs/INTEGRATE.md) · [Judge guide](JUDGE.md)
