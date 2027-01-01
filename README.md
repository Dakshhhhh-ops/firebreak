# Firebreak

**Firebreak is a lock that a lending pool on Blend's code puts in front of its loans: when someone fakes a sudden price jump, the lock refuses the loan, and no money leaves the pool.**

It runs on Stellar's test network with Blend's real pool code, and it is checked on real mainnet data, read-only.

[Live site](https://firebreak-stellar.vercel.app) · [Film](https://youtu.be/k7PmEADaBLE) · [Judge guide](JUDGE.md) · [Every claim](CLAIMS.md) · [`npx firebreak-check`](packages/cli/README.md) · [Add it to your protocol](docs/INTEGRATE.md)

[![ci](https://github.com/Dakshhhhh-ops/firebreak/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Dakshhhhh-ops/firebreak/actions/workflows/ci.yml) [![proof](https://github.com/Dakshhhhh-ops/firebreak/actions/workflows/proof.yml/badge.svg?branch=main)](https://github.com/Dakshhhhh-ops/firebreak/actions/workflows/proof.yml) [![tests](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/Dakshhhhh-ops/firebreak/test-count/badge.json)](https://github.com/Dakshhhhh-ops/firebreak/tree/test-count) [![live proof](https://raw.githubusercontent.com/Dakshhhhh-ops/firebreak/proof-live/badge.svg)](https://github.com/Dakshhhhh-ops/firebreak/tree/proof-live) [![attack log](https://raw.githubusercontent.com/Dakshhhhh-ops/firebreak/attack-log/badge.svg)](https://github.com/Dakshhhhh-ops/firebreak/tree/attack-log) [![every source lies](https://raw.githubusercontent.com/Dakshhhhh-ops/firebreak/worst-price-log/badge.svg)](https://github.com/Dakshhhhh-ops/firebreak/tree/worst-price-log)

<a href="https://firebreak-stellar.vercel.app/#/overview"><picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/img/press-still.png"><img src="docs/img/press.gif" width="700" alt="Every price source lies, and two equal test pools get the same request. $98.57 is taken from the pool without a lock, and $0 from the pool with it. Afterwards both pay an honest loan of 5 XLM."></picture></a>

*Recorded from the site's "Watch it stop a theft" button, on Stellar's test network. [Press it yourself](https://firebreak-stellar.vercel.app/#/overview).*

## The problem

A lending pool lets you borrow against what you deposit, your **collateral**. To know what that deposit is worth, the pool asks a **price feed**. So if someone fakes the price, the pool thinks their deposit is worth far more than it is and lends them far more. They keep the loan and leave the deposit behind.

That happened on Stellar on 22 February 2026. A feed said 106.74 for USTRY, a token that traded at about 1.057. The pool's own check refused that price once, then accepted it when it came a second time. An attacker used it to borrow $10.87 million from one pool on Stellar, with three loans in 217 seconds ([the timeline](docs/DETAILS.md#the-incident-22-feb-2026-utc), [the claims](CLAIMS.md#the-incident)).

It doesn't only happen on Stellar. Since 2020 wrong prices took $582.7 million from 57 lending protocols ([every case](eval/attacks-elsewhere/README.md)).

## How it works

The lock is a small contract that becomes the pool's admin. In the code and file names it is called the **door** ([contracts/firebreak-door](contracts/firebreak-door)). Before anything leaves the pool, the lock checks the price against its own recent history and against a **second source**, another price feed. If the price jumped falsely, it says no.

```mermaid
flowchart LR
    A["Borrower, app or bot"] -- "deposit, repay" --> P[("Blend pool<br/>Blend's code, unchanged")]
    A -- "borrow, or take<br/>collateral out" --> L{"The lock"}
    F["The pool's price feed"] --> L
    S["A second source,<br/>such as Reflector"] --> L
    L -- "the price is normal and the loan<br/>is covered at the worst recent price" --> P
    L -. "a sudden false price" .-> R["Refused:<br/>nothing leaves the pool"]
```

**How it holds the money back:** the pool's `min_collateral` setting stays at its maximum, so Blend itself refuses any request that would leave someone in debt. The lock lowers that number for one checked request and raises it again, all in the same transaction. If any step fails, the whole transaction is undone ([the lock's code](contracts/firebreak-door/src/lib.rs), [how it works](docs/DOOR.md#how-it-works)).

What if every price source lies at once? Then comparing two sources doesn't help, because they agree. So lock v3, the current version, also asks whether the loan would still be covered at the worst of the last 20 prices. In the run in this picture, Blend's pool had already sent 612.49 XLM when that check said no, and the whole transaction was undone:

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/img/inside-dark.svg"><img src="docs/img/inside-light.svg" width="340" alt="One refused loan in five steps. Two price sources agree, both lie. Our lock opens the pool, the pool sends 612.49 XLM, our lock closes the pool. The loan is not covered at the lowest of the last 20 prices, so all of it is undone and the thief gets $0."></picture>

<!-- top:start (scripts/proof-table.ts) -->
Every price source lied to two equal test pools in the same second: the pool that only compares its two sources [paid](https://stellar.expert/explorer/testnet/tx/7139586def1cd33dc9b9e6991872ff6e423422fae18d3cbbf07139ba12bc6841), the pool with lock v3 [refused](https://stellar.expert/explorer/testnet/tx/9fe30926188dca037cbe87bdf2382873708066a37224ad992839eb2ce94ed14e). [Every transaction of that run](CLAIMS.md#the-lock).
<!-- top:end -->

## Try it

**Fastest, with no install:** in a clone, `node eval/mainnet-replay/replay.ts` (Node 22.18 or newer) replays February's attack on real mainnet prices saved in the repo, read-only. It prints `refused` for each of the three loans, in under a minute.

On Stellar's test network, with pretend money and no wallet:

- **Press one button:** ["Watch it stop a theft"](https://firebreak-stellar.vercel.app/#/overview), the site's first page.
- **Run one command:** in a clone, `npm ci --prefix packages/sdk` (a few minutes the first time), then `node demo.ts` (Node 22.18 or newer). It takes about 74 s on testnet and ends "$98.57 taken without the lock, $0 with it" ([the last run](deployments/testnet-demo-run.json)).
  The demo shares its test pools, and anyone can move their prices. If it says "Somebody else is using the pools", wait a few minutes and run it again, or press the button on the site's first page.
- **Check a real pool, no clone needed:** `npx --yes firebreak-check Etherfuse` says whether the lock would refuse that pool's prices now. Any Blend pool's name or address works, or a token such as `XLM` (`--help` lists them). Read-only, on real mainnet data.
- **Keep watching a pool:** `npx firebreak-check watch <pool>` is the lender alarm. It only warns, and runs until you press Ctrl+C ([how](packages/cli/README.md#lender-alarm)).

Every step, what you need installed, what each prints, and what to do when one fails: [RUN-IT.md](docs/RUN-IT.md).

<details><summary>What <code>npx firebreak-check XLM</code> prints</summary>

<img src="docs/media/check-cli.gif" width="700" alt="npx firebreak-check XLM answers that the lock would let XLM's price through now, and names both price sources.">

</details>

## Judge it in three minutes

| Criterion | One thing to look at | One click or command |
|---|---|---|
| **Working product** | Every price source lied to two equal test pools in the same second. The pool that only compares its two sources paid; the pool with lock v3 refused | the two transactions [above](#how-it-works), or [try to rob it](https://firebreak-stellar.vercel.app/#/rob) |
| **Innovation** | The check runs inside the loan, with no change to Blend's code: Blend's pool had already sent 612.49 XLM, the lock looked at the last 20 prices, and the whole transaction was undone | [the lock's code](contracts/firebreak-door/src/lib.rs), [the picture](#how-it-works) |
| **Market fit** | Since 2020 wrong prices took $582.7 million from 57 lending protocols. On real mainnet data, read-only, the lock refuses all three loans of February's attack. Anyone can check or watch a pool without asking anyone | `node eval/mainnet-replay/replay.ts`, [who can use it](#who-can-use-it-and-whose-permission-it-needs) |
| **Code quality** | The product is a few contracts ([the map](#whats-in-this-repo-and-what-you-can-skip)). Two tools planted mistakes in them and the tests missed none; Kani proves the worst-price check and the hourly ceiling within stated bounds; GitHub builds and signs the deployed lock | [planted bugs](eval/planted-bugs/README.md), [the Kani job](.github/workflows/kani.yml), [what is proven and what is only tested](JUDGE.md#what-is-proven-and-what-is-only-tested). That the recorded transactions happened: `node scripts/verify-claims.ts` (ends `N/N PASS`) |

Where it loses: [Limits](#limits).

## What we tested

| What we tested | What happened | Source |
|---|---|---|
| February's attack, on real mainnet data, read-only | The lock's loan rule refuses all three loans of the 22 February 2026 attack | [The replay](docs/MAINNET-REPLAY.md), `node eval/mainnet-replay/replay.ts` |
| What it costs honest users, same data | False refusals: an honest price at 11 of 88,958 rounds (0.012%). Late feeds cost more: no fresh round for 14.18 hours, 0.19% of the time, and then every request that needs a price is refused | [The replay](docs/MAINNET-REPLAY.md) |
| A forward test: we published the rule first, then ran it on prices nobody had seen yet | 49 hours on live prices: 1,176 of 1,176 rounds, 6,468 prices judged, 0 alarms | [Result](eval/forward/RESULT.md), `node scripts/forward-score.ts` |
| A real outside feed | We made our test feed say XLM was worth ten times Reflector's price. The pool without the lock [paid](https://stellar.expert/explorer/testnet/tx/8cd8b1372381f4d269ab8814eb87117e47195452717a52f42146af938c67f821). Lock v3 [refused](https://stellar.expert/explorer/testnet/tx/24de0a79fa1850a3211397922f41d3d4325643ea81c0e2935e931f122c4e7ca6), because its second source, Reflector's real testnet feed, disagreed | [Record](deployments/testnet-independent-check.json) |
| Blend's own code | A pool made by Blend's own testnet factory, with lock v3 in front. We didn't change Blend: the pool runs the same wasm as Blend's published code, and so does every Blend contract in our records: 82 rows, 67 contracts, none differs | [BLEND-HASHES](docs/BLEND-HASHES.md), `node scripts/blend-hashes.ts` |
| Borrowers in a false crash | Two pools from our copy of Blend's factory (`CAUSQM3G…`). We made the pools' own test feed say XLM fell 20%. Without the lock, a liquidator [took 48% of the borrower's XLM](https://stellar.expert/explorer/testnet/tx/23b82a1c943d68726f020e6db6e91b7aba5ee8b330188c5f35d6ad497238af9d). With it, the lock [refused](https://stellar.expert/explorer/testnet/tx/8a7a5a4c281897fd9889677ca405bec7fba08e21b4b6b8a2a3f6997c19dd8457) the liquidation and the borrower kept it all. So it protects borrowers too, though not completely ([what it doesn't stop](docs/MORE.md#borrowers-in-a-false-crash)) | [Record](deployments/testnet-borrower-crash.json) |
| Attacked in public, again and again | Two equal test pools are attacked every few minutes, and every result is written down, whoever wins. A second log makes every price source lie at once. The badges at the top show both counts now | [attack-log](https://github.com/Dakshhhhh-ops/firebreak/tree/attack-log), [worst-price-log](https://github.com/Dakshhhhh-ops/firebreak/tree/worst-price-log), the rules first in [ATTACK-LOG](docs/ATTACK-LOG.md) |
| Attacks elsewhere | Since 2020 wrong prices took $582.7 million from 57 lending protocols. Worked out afterwards, the same rule refused 16 of the 20 largest. Nothing of ours ran there | [eval/attacks-elsewhere](eval/attacks-elsewhere/README.md), `node eval/attacks-elsewhere/count.ts` |

A script checks every claim on this page, and the proof page checks them again in your browser as it opens:

<img src="docs/media/proof-check.gif" width="700" alt="The proof page asks Stellar's public servers about each claim as it opens, and each row turns Confirmed.">

## Built from this code, and checked by others

[<img src="docs/media/lab-verified-build.png" width="700" alt="Stellar Lab's page for lock v3 on the test network: the badge Verified Build, beside it the badge Unverified Source Code, and Lab's note that it confirms build provenance, not source code correctness or safety.">](https://lab.stellar.org/smart-contracts/contract-explorer?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&smartContracts$explorer$contractId=CCQLTOYU4SFDXSCOEI7EHPMBRAY5NZRIIERUHCLP2JEYQNFUTNCPUE3Z;;)

- **Stellar Lab marks lock v3 "Verified Build":** the deployed file matches a GitHub Actions build of this repository. In Lab's own words this "confirms build provenance, not source code correctness or safety", and Lab also shows "Unverified Source Code". Check the signature yourself: `gh attestation verify deployments/wasm/firebreak_door_v3.wasm --repo Dakshhhhh-ops/firebreak` (it names commit `7f3cb44`).
- **Proofs, not only tests:** [Kani](crates/firebreak-proofs/README.md) checks statements for every input within stated bounds. The proofs run on the lock's current source, not on a copy. They cover v3's worst-price check (`covered_at_the_worst_prices_means_covered_at_any`, `the_range_is_the_lowest_and_highest_price`), the hourly ceiling, and that the door is closed again after every request (`the_door_is_closed_after_every_request`). [Not proven](crates/firebreak-proofs/README.md#what-is-not-proven): the contracts' storage, who may call what and calls between contracts; which requests the lock lets pass, and turning Blend's shares into tokens; the worst-price check with more assets, larger amounts, other decimals or Blend's real products; Blend itself; the price feeds and the network; and whether the owners' limits are good ones.
- **Are the tests any good?** Two tools planted mistakes in the contracts. Of the 815 that compiled, our tests caught 807 and missed none: each of the rest changes nothing a caller could see, and [planted bugs](eval/planted-bugs/README.md) gives the reason and the proof for each. The tests reach 98.6% of lock v3's lines and 97.7% of its regions ([the coverage job](.github/workflows/evidence-coverage.yml)).
- **Outside tools:** every finding of the outside checkers has a written answer, or CI fails ([OUTSIDE-CHECKS](docs/OUTSIDE-CHECKS.md)). Nobody has audited the code.

## Who can use it, and whose permission it needs

| Who | What | Whose permission |
|---|---|---|
| Anyone | `npx firebreak-check <pool>`: would the lock refuse this pool's prices now? Read-only, on real mainnet data | Nobody's |
| Anyone, always on | The lender alarm, which only warns: [the page](https://firebreak-stellar.vercel.app/#/alarm), `npx firebreak-check watch <pool>` ([how](packages/cli/README.md#lender-alarm)), or [on GitHub Actions](examples/lender-alarm.yml) | Nobody's |
| Any wallet or app | [Checks the price before it sends a user's loan](https://firebreak-stellar.vercel.app/#/app) | Only the app's own |
| A pool's owner | [The lock](https://firebreak-stellar.vercel.app/#/rob) | The owner's |

**Who installs this first:** a team opening a new pool on Blend's code ([why](docs/ADOPT.md#who-installs-this-first-and-why)). A Blend pool keeps its price setup for good, so the choice is made before it opens.

Other ways in, all read-only: an MCP server for AI clients ([`firebreak-mcp`](packages/mcp)), a TypeScript SDK for scripts and apps ([`firebreak-sdk`](packages/sdk-dist)), and a price API on the site ([`/api/verdict`](https://firebreak-stellar.vercel.app/api/verdict)).

## What it costs, and what you give up

- **What it costs:** about 282 XLM a year and 8 transactions ([the bill](docs/ADOPT.md#what-it-costs-in-xlm)). A borrower pays about 0.02 US cents more for each loan through the lock.
- **The catch: it turns away some honest borrowers too.** Of 100 real loans that stayed open at the two pools that lend today, the worst-price rule refused 6 of the 94 that the hourly ceiling let through. The ceiling refused 6 others ([real loans](CLAIMS.md#real-loans)).
- **When a feed is late, borrowing pauses.** On real mainnet data, read-only, that was 0.19% of the time, longest 35.7 minutes ([the replay](docs/MAINNET-REPLAY.md)).
- **Apps and bots must borrow through the lock** ([which calls](docs/DOOR.md#how-it-works)). Your pool's code stays Blend's.

## What's in this repo, and what you can skip

The repo is large because every claim keeps its evidence. The product is small.

<!-- read:start (scripts/proof-table.ts) -->
**The product is 3 contracts and the library two of them share ([CORE.md](CORE.md)); the other folders in contracts/ are not the product. What to read, 6 of the repo's 1285 files:**

1. [README.md](README.md): what it is, how to run it, where it loses
2. [CLAIMS.md](CLAIMS.md): each claim with the link or command that proves it
3. [contracts/firebreak-door/src/lib.rs](contracts/firebreak-door/src/lib.rs): the lock
4. [contracts/owner-delay/src/lib.rs](contracts/owner-delay/src/lib.rs): the contract that makes the owner's changes wait
5. [eval/mainnet-replay/replay.ts](eval/mainnet-replay/replay.ts): the replay on real mainnet prices, read-only
6. [docs/ADOPT.md](docs/ADOPT.md): what a pool's owner does and pays, and what breaks for each caller

The rest: the website (302 files), the evidence (273 files in eval/, and 1657 saved copies of test-network transactions in deployments/evidence/), the other contracts and tools, and 51 GitHub workflows that check it again.
<!-- read:end -->

| If you want to… | Open | You can skip |
|---|---|---|
| **See the product** | [the lock](contracts/firebreak-door/src/lib.rs) · [CORE.md](CORE.md) · [how the code fits](docs/CODE-MAP.md) · [the site](https://firebreak-stellar.vercel.app) | the old emergency stop (`firebreak-guardian`), the test feeds, `contracts/fixtures` |
| **Try it** | [the button](https://firebreak-stellar.vercel.app/#/overview) · `node demo.ts` · `npx firebreak-check XLM` | `scripts/`: one runner per study ([the list](scripts/README.md)) |
| **Check a claim** | [CLAIMS.md](CLAIMS.md) · `node scripts/verify-claims.ts` · [the replay](docs/MAINNET-REPLAY.md) | `eval/`, `deployments/evidence/`, every workflow whose name starts with `evidence-` |
| **Use it** | [ADOPT.md](docs/ADOPT.md) (a pool's owner) · [INTEGRATE.md](docs/INTEGRATE.md) (an app or contract) · [the CLI](packages/cli/README.md) | the other folders in `packages/` |
| **Dig into history** | [earlier versions](docs/README.md#earlier-versions) | all of it, if you are judging the current lock |

Every other page, by question: [docs/README.md](docs/README.md).

## What is real and what is ours

- **Real:** Blend's code (the same wasm hashes Blend publishes, [BLEND-HASHES](docs/BLEND-HASHES.md)); Reflector's testnet feed, read through our adapter contract (`CCVN7DBW…`, [the translator](deployments/testnet-reflector.json)), in [one run](deployments/testnet-independent-check.json); real mainnet prices and February's real loans, read-only ([the replay](docs/MAINNET-REPLAY.md)).
- **Ours:** the test price feeds that lie in the theft demos, the test pools and the test money.
- Nobody outside the team uses it, and nobody has audited it.

## Limits

- **It is beaten by a lie that lasts 95 minutes,** and by two price sources lying together from the start. When every source keeps lying that long, the lie becomes the recent history that the lock compares against. Then only the hourly ceiling is left.
- **At the two pools that lend today it goes in through [the switch](docs/SWITCH.md) and checks new loans only.** Collateral can still leave at a false price.
- **Apps and liquidator bots must call the lock and read `Refused`.** The SDK's `lockDone` throws `RefusedError` on it ([the pattern](examples/borrow-through-the-door.ts)).
- **Whoever owns the lock can switch it off.** Use a multisig behind the owner delay ([what the owner can do](JUDGE.md#what-the-locks-owner-can-do)). Our install script won't set up a real lock without an owner delay, but someone who calls the contract directly can skip that and leave one key in sole control.
- **One agreeing second source is enough to pass the check.** Strict mode, `set_require_all_refs`, makes every second source count, but refuses more honest loans when a feed is slow ([the limit](CLAIMS.md#the-lock)).

The hard questions: [JUDGE-MORE.md](docs/JUDGE-MORE.md#hard-questions). Every way to beat it that we know of: [HOW-TO-BEAT-FIREBREAK.md](docs/HOW-TO-BEAT-FIREBREAK.md).

<details><summary><b>Words used here</b></summary>

- **Blend:** the lending code that most pools on Stellar run. A **pool** is one copy of it, with its own money and settings.
- **collateral:** what a borrower deposits so that they may borrow. The pool values it with a price feed.
- **price feed (oracle):** a contract that publishes prices. **Reflector** is Stellar's main price feed service.
- **round:** one price update from a feed.
- **liquidation:** when a loan looks under-covered, anyone (a **liquidator**) may repay part of it and take the borrower's collateral at a discount.
- **lock:** our contract in front of a pool's loans; it judges the price first. In code and file names it is the **door**.
- **lock v3:** the lock's current version, on the test network.
- **the switch:** goes between the lock and a pool whose owners can only set its status; it checks new loans only.
- **hourly ceiling:** the most of each asset that may leave in any hour, set by the owner.
- **second source:** another price feed the lock compares the pool's price with.
- **`Refused`:** how the lock says no. The transaction still goes through, so apps don't crash, but it lends nothing.
- **XLM:** Stellar's own coin. **Test network:** Stellar's network for testing, where tokens are worth nothing. **Mainnet:** the real one.
- **wasm:** the compiled file of a contract, which the network runs.
- **multisig:** an account that needs several people to sign together.

</details>

<details><summary><b>For a pool's owner</b></summary>

- **What you get:** when a price jumps falsely, the lock refuses new loans. It also stops borrowers who still owe money from taking their collateral out ([the switch](docs/SWITCH.md): new loans only). Your pool's code stays Blend's.
- **The setup we recommend:** several people own the lock together (a multisig), and every owner change waits a day or more (the owner delay, [ADOPT](docs/ADOPT.md#what-you-keep-and-how-to-take-it-out)). Freezing is at once; every other change, including any that lifts a freeze, waits the delay.
- **Stricter:** strict mode (`set_require_all_refs`) makes every second source agree. The cost is more refused honest loans when a feed is slow.
- **Steps, cost and how to take it out again:** [ADOPT.md](docs/ADOPT.md). For an app or contract: [INTEGRATE.md](docs/INTEGRATE.md).

</details>

<details><summary><b>Contract IDs on the test network, and how to build</b></summary>

Lock v3 `CCQLTOYU4SFDXSCOEI7EHPMBRAY5NZRIIERUHCLP2JEYQNFUTNCPUE3Z` ([on stellar.expert](https://stellar.expert/explorer/testnet/contract/CCQLTOYU4SFDXSCOEI7EHPMBRAY5NZRIIERUHCLP2JEYQNFUTNCPUE3Z)), and [its pool](https://stellar.expert/explorer/testnet/contract/CCKJMFT6ACRIRYIYUN45OATE42KSKWNGKVJWLOPB2RQKP6YYX4LFVC5D). Which build is deployed, with the hash of each file: [JUDGE.md](JUDGE.md#scope-for-an-auditor).

In a clone, Node 22.18 or newer:

```sh
npm ci --prefix packages/sdk
node demo.ts                                        # the theft and the refusal, on testnet
cargo test --locked -p firebreak-door -p firebreak-owner-delay   # the lock's and the owner delay's tests
node eval/mainnet-replay/replay.ts                  # the rule on real mainnet prices, read-only, no key
```

`cargo` needs Rust from rustup, which picks the version itself; the first build is long. Each step with what it prints: [RUN-IT.md](docs/RUN-IT.md). Building: [AGENTS.md](AGENTS.md); more ways to run it: [MORE.md](docs/MORE.md#from-the-readme).

</details>

**[More](docs/MORE.md)** · [Judge guide](JUDGE.md) · [Every claim](CLAIMS.md) · [Add it to your protocol](docs/INTEGRATE.md)
