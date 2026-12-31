# Judge guide

<!-- read:start (scripts/proof-table.ts) -->
**What to read, 6 of the repo's 1247 files:**

1. [README.md](README.md): what it is, how to run it, where it loses
2. [CLAIMS.md](CLAIMS.md): each claim with the link or command that proves it
3. [contracts/firebreak-door/src/lib.rs](contracts/firebreak-door/src/lib.rs): the lock
4. [contracts/owner-delay/src/lib.rs](contracts/owner-delay/src/lib.rs): the contract that makes the owner's changes wait
5. [eval/mainnet-replay/replay.ts](eval/mainnet-replay/replay.ts): the replay on real mainnet prices, read-only
6. [docs/ADOPT.md](docs/ADOPT.md): what a pool's owner does and pays, and what breaks for each caller

The rest: the website (281 files), the evidence (270 files in eval/, and 1657 saved copies of test-network transactions in deployments/evidence/), the other contracts and tools, and 50 GitHub workflows that check it again.
<!-- read:end -->

## Scope for an auditor

The product is these contracts ([CORE.md](CORE.md)); everything else is tests and evidence. Lines and hashes are written by `node scripts/proof-table.ts` from the source files and from `deployments/wasm`.

<!-- scope:start (scripts/proof-table.ts) -->
| Contract | What it is | Source lines, tests left out | Deployed file on testnet, sha256 |
|---|---|---|---|
| [firebreak-door](contracts/firebreak-door/src/lib.rs) | The lock, v3 | 777 | `5b65c0b38cb6a8053bf00974edab5f1e328bf99f46bbb6b398cb31006fa39142` ([firebreak_door_v3.wasm](deployments/wasm/firebreak_door_v3.wasm), [record](deployments/testnet-lock-v3.json)) |
| [firebreak-policy](contracts/firebreak-policy/src/lib.rs) | The policy engine, which the lock asks whether a price is normal | 953 | `52e56b1268d4677697d0d3d15fedf25517358d7c953ed31d5003216508642ec5` ([firebreak_policy.wasm](deployments/wasm/firebreak_policy.wasm), [record](deployments/testnet-lock-v3.json)) |
| [firebreak-core](contracts/firebreak-core/src/lib.rs) | A library inside both: the price rule and its math | 333 | built into the two above |
| [owner-delay](contracts/owner-delay/src/lib.rs) | Optional: the owner that makes changes wait, version 4 | 371 | `f2b7bf23f0bdd604769e27f2ca7add06a1a8cad62da40c1fff07323833b87e54` ([firebreak_owner_delay_v4.wasm](deployments/wasm/firebreak_owner_delay_v4.wasm), [record](deployments/testnet-owner-delay-v4.json)) |
<!-- scope:end -->

## Start here

- **What it is:** a lock for a Blend lending pool. The lock is a contract that the pool's admin is set to. It checks the prices before it passes a request on to the pool. When someone fakes a sudden price jump, the lock refuses the loan, and no money leaves the pool.

> **For a pool's owner**
> - **What you get:** the lock refuses loans, and collateral withdrawals by accounts in debt, at a sudden false price (behind [the switch](docs/SWITCH.md), new loans only). Your pool's code stays Blend's.
> - **What it costs:** about 282 XLM a year and 8 transactions ([the bill](docs/ADOPT.md#what-it-costs-in-xlm)).
> - **What you give up:** apps and liquidator bots must send loans, and fills that keep the debt, to the lock. When the feed is late, the lock refuses every request that needs a price, so borrowing pauses: on real mainnet data, read-only, 0.19% of the time, longest 35.7 minutes ([the replay](docs/MAINNET-REPLAY.md)). Deposits and repayments still go straight to the pool ([which calls need the lock](docs/DOOR.md#how-it-works)).
> - **The setup we recommend:** a multisig as the owner, behind the owner delay, with a delay of a day or more ([ADOPT](docs/ADOPT.md#what-you-keep-and-how-to-take-it-out)).

**For judges, five ways in** (Stellar's test network, pretend money, no wallet):

- **Press one button:** ["Watch it stop a theft"](https://firebreak-stellar.vercel.app/#/overview), the site's first page.
- **Run one command:** in a clone, `npm ci --prefix packages/sdk` once, then `node demo.ts` (Node 22.18+). It takes about 74 s on testnet and ends "$98.57 taken without the lock, $0 with it" ([the last run](deployments/testnet-demo-run.json)).
- **Check every claim:** `node scripts/verify-claims.ts` reads each one back from the network and ends `N/N PASS`. Or press "Check all" on [the proof page](https://firebreak-stellar.vercel.app/#/proof).
- **What is real and what is ours:** [the short list](README.md#what-is-real-and-what-is-ours).
- **The film:** ▶ [watch it on YouTube](https://youtu.be/k7PmEADaBLE).

| What we tested | What happened | Source |
|---|---|---|
| February's attack, on real mainnet data, read-only | The lock's loan rule refuses all three loans of the 22 February 2026 attack | [The replay](docs/MAINNET-REPLAY.md), `node eval/mainnet-replay/replay.ts` |
| What it costs honest users, same data | False refusals: an honest price at 11 of 88,958 rounds (0.012%). A late feed costs more: no fresh round for 14.18 hours, 0.19% of the time, and then the lock refuses every request that needs a price | [The replay](docs/MAINNET-REPLAY.md) |
| A forward test: the rule was public first | 49 hours on live prices: 1,176 of 1,176 rounds, 6,468 prices judged, 0 alarms | [Result](eval/forward/RESULT.md), `node scripts/forward-score.ts` |
| A real outside feed | We made our test feed say XLM was worth ten times Reflector's price. The pool without the lock [paid](https://stellar.expert/explorer/testnet/tx/8cd8b1372381f4d269ab8814eb87117e47195452717a52f42146af938c67f821). Lock v3 [refused](https://stellar.expert/explorer/testnet/tx/24de0a79fa1850a3211397922f41d3d4325643ea81c0e2935e931f122c4e7ca6), because its second source, Reflector's real testnet feed, disagreed | [Record](deployments/testnet-independent-check.json) |
| Blend's own code | A pool made by Blend's own testnet factory, with lock v3 in front. It runs the same wasm as Blend's published code, and so does every Blend contract in our records: 82 rows, 67 contracts, none differs | [BLEND-HASHES](docs/BLEND-HASHES.md), `node scripts/blend-hashes.ts` |
| Borrowers in a false crash | We made the pools' own test feed say XLM fell 20%. Without the lock, a liquidator [took 48% of the borrower's XLM](https://stellar.expert/explorer/testnet/tx/23b82a1c943d68726f020e6db6e91b7aba5ee8b330188c5f35d6ad497238af9d). With it, the lock [refused](https://stellar.expert/explorer/testnet/tx/8a7a5a4c281897fd9889677ca405bec7fba08e21b4b6b8a2a3f6997c19dd8457) the liquidation and the borrower kept it all. So it partly protects borrowers ([what it doesn't stop](docs/MORE.md#borrowers-in-a-false-crash)) | [Record](deployments/testnet-borrower-crash.json) |

- **Re-run the whole install yourself:** in Actions, open [full-install](.github/workflows/full-install.yml) and press Run workflow. A fork works, and it uses fresh test keys only. In about four minutes it opens a new pool from our copy of Blend's factory and code and installs the lock. Then it borrows straight from the pool, which Blend refuses, and borrows through the lock, which ends in Done ([a passed run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52940673203)).
- **Claims and proofs:** [CLAIMS.md](CLAIMS.md) gives one link that proves each claim. Where it loses: [Limits](README.md#limits).
- **Risk:** by default one owner key can switch the lock off or change its settings at once. On testnet we also run the owner as a [multisig that needs two of three signatures](deployments/testnet-multisig-owner.json), and as [the newest owner delay](deployments/testnet-owner-delay-v4.json), a contract that makes every change except a freeze wait ([Limits](README.md#limits), [every owner call and its test](#what-the-locks-owner-can-do)).
- **Real:** the transactions on the test network, Blend's code ([the same wasm hashes](docs/BLEND-HASHES.md)), Reflector's testnet feed in [one run](deployments/testnet-independent-check.json), lock v3's deployed file, which was built from this code ([the rebuild](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52482353253)), and real mainnet prices and loans, read-only.
- **Ours:** the test price feeds that lie in the theft demos, the test pools and the test money. 0 outside users, no audit, one owner key by default.
- **Who can use it without anyone's permission:** anyone, with `npx firebreak-check <pool>` or the lender alarm; any app, for its own users. Only the full lock needs the pool owner ([the table](README.md#who-can-use-it-and-whose-permission-it-needs)).
- **Since the film:** the film shows the earlier lock. Lock v3 uses the same loan rule. The multisig owner and the owner delay came later.

**Words used here, in plain terms**

- **Pool:** a Blend lending market. People deposit tokens, and others borrow against collateral.
- **Pool admin:** the one account that can change a pool's settings. When installed, the lock becomes the admin.
- **`min_collateral`:** a Blend setting. The lock sets it so high that Blend refuses every loan that does not come through the lock.
- **Lock:** our contract, set as the pool's admin. Loans go through it, and it passes a loan on to the pool only when the prices pass its check.
- **Owner-delay:** a contract that owns the lock. It makes every change wait, except a freeze.
- **Keeper:** a scheduled job that posts new prices to our test price sources.
- **Testnet:** Stellar's test network; its money is pretend.
- **Reflector, RedStone:** price sources on Stellar that other people run. Reflector feeds Blend's pools. RedStone is a second source.
- **Kani:** a tool that proves a piece of code correct for every possible input. A test checks only some inputs.
- **Mutants:** copies of our code, each with a planted bug. The tests must catch every one.

> **Why a pool owner would install it**
>
> - Since 2020 wrong prices took $582.7 million from 57 lending protocols ([every case](eval/attacks-elsewhere/README.md)).
> - On 22 February 2026 one false price let an attacker borrow $10.87 million from one pool on Stellar ([what happened](docs/DETAILS.md#the-incident-22-feb-2026-utc)).
> - On 27 February 2026 one account paid YieldBlox's lenders back 59,619,554.85 XLM, 982,541.44 USDC and 13,323.03 EURC. The day before, 59,329,560.1 XLM had reached it from an account that stellar.expert's directory calls "SDF Product and Innovation Hot". No pool can count on that happening again ([how February ended](docs/WHO-NEEDS-IT.md#how-february-ended)).
> - The two pools that lend today hold $105,250,645 of deposits at ledger 66250524, on real mainnet data, read-only ([the data](packages/census/dollars/dollars-2026-12-29.json)). The lock can be installed on both, for new loans, at about 282 XLM a year and 8 transactions ([the bill](eval/lock-bill.md)).
> - On real mainnet data, read-only, the lock's loan rule refused an honest price at 11 of 88,958 rounds (0.012%) ([the replay](docs/MAINNET-REPLAY.md)). Blend's code does not change.

**What the judges asked for, and where it is**

| Criterion | Where to look |
|---|---|
| Working product (thirty) | [Rob the test pool](https://firebreak-stellar.vercel.app/#/rob) · `node eval/mainnet-replay/replay.ts` · ["Check all"](https://firebreak-stellar.vercel.app/#/proof) · [v3 on a copy of mainnet state, read-only](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52800406920) |
| Innovation (twenty-five) | [The lock's code](contracts/firebreak-door/src/lib.rs#L635-L708) · [The same false price, N times](#the-same-false-price-stored-n-times) · [Kani proofs](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52850641421) · ["Fake the price"](https://firebreak-stellar.vercel.app/#/copy) |
| Market fit (twenty-five) | [Market fit](docs/JUDGE-MORE.md#market-fit) · [Pool deposits](packages/census/dollars/dollars-2026-12-29.json) · [For a pool's owner](docs/ADOPT.md) · [Who installs it first](docs/ADOPT.md#who-installs-this-first-and-why) · [For liquidator bots](docs/ADOPT.md#for-liquidator-bots) · [Add it to your protocol](docs/INTEGRATE.md) · [Test your plan](https://firebreak-stellar.vercel.app/#/plan) |
| Code quality (twenty) | [Planted bugs](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52715820198) · [Coverage](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52706071710) · [Byte-for-byte rebuild](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52482353253) · [CLAIMS.md](CLAIMS.md) · `node scripts/proof-table.ts --check` |

## What a pool can do today

| Option | Fits a pool already open? | Needs a bot or a key in time? | February's lie | Where it stops |
|---|---|---|---|---|
| Its own price check | Yes, it is already there | No | Paid out once the lie was stored twice ([the table](#the-same-false-price-stored-n-times)) | Set when the pool opens |
| A feed of two or three sources | Never: a Blend pool keeps its feed | No | Stopped | When two sources lie together, the feed follows them, and nothing limits the loss ([the comparison](docs/WHY-NOT-A-FEED.md)) |
| Stop new loans by hand | Yes | A person or a bot with the admin key | Too late: YieldBlox stopped new loans [71 minutes after the last](https://stellar.expert/explorer/public/tx/e351d036a15a91b5de3d5d2f8717a82adfffe171ce147398c1d44a56ee3e4a88) of the attacker's three loans | It is a race |
| Firebreak | Yes, for new loans | No bot. The owner's key is needed only to install it | Its loan rule refused all three loans (the replay) | Beaten by a lie that lasts 95 minutes. After that, only the hourly ceiling limits the loss |
| A lender's or app's own check, no owner needed: [check any pool](https://firebreak-stellar.vercel.app/#/), `npx firebreak-check XLM`, [`firebreak-mcp`](https://www.npmjs.com/package/firebreak-mcp) | Yes, today | No | Would have warned (the same rule refused all three loans in the replay) | It only warns. It stops nothing |

## Hard questions

**Why would a pool's owner install it?** The cost is known in advance: for a pool like Fixed v2.1, about 282 XLM a year and 8 transactions; a new pool pays a little less ([the bill](docs/ADOPT.md#what-it-costs-in-xlm)). Blend does not have to approve anything, because Blend's code does not change. And the lock does not rely on someone paying lenders back after an attack.

**What if the lock is wrong?** On real mainnet data, read-only, it refused an honest price at 11 of 88,958 rounds (0.012%). A late feed costs more. There was no fresh round for 14.18 hours, 0.19% of the time, and in those hours the lock refused every request that needed a price. A liquidator who repays the debt in the same request goes through at any price. The owner can remove the lock with one call, `give_back`, which needs no price ([how to leave](docs/ADOPT.md#what-you-keep-and-how-to-take-it-out)).

**Is it ready for real money?** No. "No owner has said yes, and it isn't ready for real money. An outside audit comes before that." ([Who needs it](docs/WHO-NEEDS-IT.md))

**Why not just use two or three oracles?** Do, if you open a new pool. A feed that uses the price two of three sources agree on costs less, needs no app change, and stops a false loan when one source is wrong. But when two sources are wrong together, the feed follows them, and nothing limits the loss. The lock's hourly ceiling still limits it. A Blend pool can never change its feed, so a pool that is already open can only add the lock. [The comparison](docs/WHY-NOT-A-FEED.md).

**Why refuse withdrawals of collateral while in debt?** At a false high price, that withdrawal is a loan in another form. A borrower takes out collateral that their debt still needs, and the lenders lose the rest. So the lock checks it like a loan. It never blocks the way out: deposits, repayments and withdrawals by accounts with no debt work at any price ([the table](docs/DOOR.md#how-it-works)). Behind the switch, this withdrawal stays open ([what it leaves open](docs/SWITCH.md#what-the-switch-leaves-open)).

**What happens to liquidations?** A liquidator who repays the debt in the same request goes through at any price, even while the lock refuses loans. A liquidator who takes over the debt goes through the lock. In v3 that liquidation passes in a real crash, when every second source agrees, if the debt is covered at the worst recent prices: [passed](https://stellar.expert/explorer/testnet/tx/464c1dddd8402351c988af5c8223292e7e419521a70ec54558f13d517eeda35f) · [refused](https://stellar.expert/explorer/testnet/tx/ee40b6a4e8abe42b5929747e313a377aac7e9ad42f3e54f990f9b8fa765684c7). A false price can still start a liquidation, as at every Blend pool. [More](docs/MORE.md#liquidations).

**What can the owner do to depositors?** By default the owner needs one signature and waits no delay to do any of this: send the pool's own admin calls through the lock, change the ceiling and the price rule, or remove the lock with `give_back`, which hands the pool back at once ([the list](docs/ADOPT.md#what-you-keep-and-how-to-take-it-out)). With [the delay contract](contracts/owner-delay/src/lib.rs) as owner, freezing is at once; every other change, including any that lifts a freeze, waits the delay. We recommend a delay of a day or more ([ADOPT](docs/ADOPT.md)). `install-lock.ts` has no default delay.

**Can one borrower block the pool by using up the hourly ceiling?** Yes, for one to two hours, and it costs little more than fees. The borrower borrows up to the ceiling and repays in the same transaction. The owner ends it at once by raising the ceiling with `set_rule`. With the delay contract as owner, that raise waits the delay too. Test [`a_blocker_pays_almost_nothing_and_the_owner_can_end_it`](contracts/firebreak-door/src/test/ceiling.rs), and [the attack table](docs/DOOR-ATTACKS.md).

**How does an app know it was refused?** The transaction succeeds and lends nothing. The lock returns `Refused`, with the asset and the reason. Read the return value, not the transaction status ([INTEGRATE](docs/INTEGRATE.md), test `a_fill_is_judged_by_what_it_brings`).

## What the lock's owner can do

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

## When something breaks

| What breaks | What the lock does |
|---|---|
| A price is too old | Refuses loans, and collateral withdrawals by accounts in debt. Deposits, repayments and withdrawals without debt work at any price |
| No second source answers | Refuses (`NoSecondSource`) |
| One source lies | Refuses ([the table](#the-same-false-price-stored-n-times)) |
| Both sources lie | Refuses, until a lie that lasts 95 minutes. After that, only the hourly ceiling limits the loss |
| A real crash | A liquidator who repays the debt in the same request goes through at any price ([liquidations](docs/MORE.md#liquidations)) |
| The owner key is lost, or hostile | Lost: nobody can take the pool back. Hostile: `give_back` hands the pool to any address, with no delay, unless the owner is [a contract that makes changes wait](contracts/owner-delay/src/lib.rs). Use a multisig ([Limits](README.md#limits)) |
| A bug in the lock | The owner removes it with one call. Blend's code was never changed |

## Take it, it is yours

| You are | Start with |
|---|---|
| A pool's owner | [ADOPT.md](docs/ADOPT.md), then `install-lock.ts --dry-run`, which sends nothing |
| Opening the next pool | [NEW-POOL.md](docs/NEW-POOL.md) |
| An app or a wallet | [`firebreak-sdk`](https://www.npmjs.com/package/firebreak-sdk), or `npx firebreak-check XLM` |
| An AI agent | [`firebreak-mcp`](https://www.npmjs.com/package/firebreak-mcp) |
| A price feed's operator | [Shadow watch](https://firebreak-stellar.vercel.app/#/watch): the frozen rule, run on real mainnet data, read-only |

[MIT](LICENSE). "We have no user and no income, and we name no price" ([what would prove us wrong](docs/FIRST-MARKET.md#what-would-prove-us-wrong)).

<!-- top:start (scripts/proof-table.ts) -->
Every price source lied to two equal test pools in the same second. The pool that only compares its two sources [paid](https://stellar.expert/explorer/testnet/tx/7139586def1cd33dc9b9e6991872ff6e423422fae18d3cbbf07139ba12bc6841); the pool with lock v3, the current version, [refused](https://stellar.expert/explorer/testnet/tx/9fe30926188dca037cbe87bdf2382873708066a37224ad992839eb2ce94ed14e). The lock refuses in one of two ways. A loan not covered at the worst recent price fails, and nothing moves (error #8, as here). A price that jumped, is too old or has no second source that agrees is refused inside a transaction that succeeds, answers `Refused` (`Abnormal`) and lends nothing.
<!-- top:end -->

## More to run

**First, replay the real attack** (Git, Node 22.18 or newer, no key, about a minute):

```sh
git clone https://github.com/Dakshhhhh-ops/firebreak && cd firebreak
node eval/mainnet-replay/replay.ts
```

It uses real prices from Stellar's main network, read-only. The lock's loan rule refuses all three loans of the 22 February 2026 attack. Since then it has refused an honest price at 11 of 88,958 rounds (0.012%). The replay covers the loan rule only, not v3's change to liquidations.

**Second, try to steal from it:** open https://firebreak-stellar.vercel.app/#/rob. It uses pretend money and needs no wallet. Two equal test pools get your false price. The one without the lock pays out, and the one with the lock refuses.

**Third, ask the lock's price check about XLM:**

```sh
npx firebreak-check XLM
```

## If you want more

**No wallet, no install:**

- ["Play it all for me"](https://firebreak-stellar.vercel.app/#/rob/play): the second step, played for you. Afterwards, both pools still pay out an honest loan.
- [Stellar Lab](https://lab.stellar.org/smart-contracts/contract-explorer?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&smartContracts$explorer$contractId=CCQLTOYU4SFDXSCOEI7EHPMBRAY5NZRIIERUHCLP2JEYQNFUTNCPUE3Z;;) marks lock v3 "Verified Build". That means the deployed file matches GitHub's signed build of our code. It says nothing about whether the code is correct.
- ["Check all"](https://firebreak-stellar.vercel.app/#/proof): your browser asks Stellar whether the transactions behind our claims exist and ended as we say.
- ["Fake the price"](https://firebreak-stellar.vercel.app/#/copy): a copy of a real pool gets the same loan request with and without the lock, at an assumed price. Two of the four lies get past the lock. In one, every source lies for the whole window. In the other, a borrower takes their collateral out directly at the pool, past the switch (the version of the lock for pools already open), which checks new loans only. v3 changes liquidations and adds a strict mode that is off by default. It does not change how loans are judged, so it is still two of the four.

**Run more, on Windows Git Bash:**

```sh
npm ci --prefix packages/sdk
node scripts/worst-price-log.ts check story   # the paid and the refused request, read from the network again
bash scripts/verify.sh                         # every recorded transaction against the network
node scripts/verify-claims.ts                  # every transaction and contract on these pages and in CLAIMS.md, read again from the network, no install
node scripts/proof-table.ts --check            # every number on these pages against its source
gh attestation verify deployments/wasm/firebreak_door_v3.wasm --repo Dakshhhhh-ops/firebreak   # GitHub's signature: who built the lock's file, from which commit
```

**Coverage:** the contract tests reach 98.6% of lock v3's lines and 97.7% of its regions, and CI fails under 96.6% ([the run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52706071710); every contract in [CLAIMS.md](CLAIMS.md#the-lock)).

**Proofs** ([kani.yml](.github/workflows/kani.yml), Kani on the lock's checks around the frozen math; bounds in [crates/firebreak-proofs](crates/firebreak-proofs/README.md#the-lock)). All are proven [on main](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52850641421). Two earlier runs there stopped before the covered proof finished, most likely because they ran out of memory. This run had more swap:

- `the_range_is_the_lowest_and_highest_price`: the worst prices are the lowest and the highest real price among the rounds the policy judges. Not proven: more rounds than a feed returns.
- `covered_at_the_worst_prices_means_covered_at_any`: covered at the worst prices means covered at every mix of prices within the ranges. Not proven: more than two assets, and the exact products of Blend's amounts and prices, which the proof replaces with their rules (sign, growth).
- `two_clock_hours_never_pass_more_than_the_cap`: no sixty minutes let more than the ceiling out, counted the way the lock counts it. Not proven: the conversion of Blend's shares into tokens.
- `sixty_minutes_touch_two_clock_hours_at_most`: any sixty minutes fall in at most two of the lock's clock hours. The proof above needs this.
- `the_door_is_closed_after_every_request`: `forward()` leaves `min_collateral` at `CLOSED` whenever it ends without an error. Not proven: the pool, the engine and the feeds themselves, which the proof lets answer anything.

**Read:** [Limits](README.md#limits), where it loses · [Liquidations](docs/MORE.md#liquidations) · [More for judges](docs/JUDGE-MORE.md): the four criteria, claims to check, market fit · [Price sources](docs/SOURCES.md): independence, what fails, false alarms, EURC · [Add it to your protocol](docs/INTEGRATE.md): a Blend pool, your own contract or your app, without reading the repo · [For a pool's owner](docs/ADOPT.md): steps, cost, what changes, how to leave

## The same false price, stored N times

The February lie, 100 times the price, stored again in every round. The table shows when a loan that only the lie covers is first paid out:

| Setup | Paid at |
|---|---|
| The YieldBlox pool's setup: Blend's checks alone, with its price adapter's 10% check | N=2 |
| Lock v3, both sources lying | N=20, 95 minutes after the first |
| Lock v3, one honest source | Never: refused at every N up to 60 |

The slowest attack: two lying sources raise the price slowly enough that the jump check never refuses. They need about 54 hours to walk the price up to 100 times, and the hourly ceiling caps each of those hours. Tests in [the replay](crates/replay-lab/src/lib.rs) and [worst.rs](contracts/firebreak-door/src/test/worst.rs), numbers in [CLAIMS](CLAIMS.md#the-worst-price-rule).
