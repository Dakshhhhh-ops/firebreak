# What we tested, and how to repeat it

<!-- checked:start. scripts/proof-table.ts looks for the source of every number up to the end mark. -->
## What we tested

The [README](MORE.md#more-proof) names some results. These are all of them, with what went wrong.

- 118,800 systematic calls at a false price, on Blend's own pool code: nobody who still owed something got a loan or collateral. 425,647 random calls by five people who set both prices: no loss was larger than the ceiling counted. GitHub marks [the run with these two counts](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52169658305) as failed, for a wrong set-up in one other test. Corrected, [all 83 tests pass](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52178293903). They caught all 61 mistakes we [planted](../scripts/mutants/README.md) in [the run of 27 December 2026](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52168311204). They caught them all again in [a later run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52395946780), and in [a run on main](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52680301190), on the earlier lock's code as it is now.
- In 1,085,309 more calls a [second program](MODEL.md) gave the same answers. Together that makes 1,629,756 test calls on the earlier lock, and none broke its rules.
- [The worst-price rule](WORST-PRICE.md), for the case that every price source lies at once: [the recorded loan it refused](https://stellar.expert/explorer/testnet/tx/9fd322c7c6a81a630dfb8b6a34ad2e586e2efb334a7118d40993a1914d5e491e) at the earlier lock, and about every ten minutes [a public round](https://github.com/Dakshhhhh-ops/firebreak/tree/worst-price-log). It would have refused 6 of 158 real requests, all of them among 94 new loans. The other results on this page are from the lock without it.
- [Ten simulated users](TEN-USERS.md) on the test network, four times for four hours: all 38,914 calls were answered as the rules say, no coin was missing. While both price sources lied, the four pools lent $39,946 that nothing covered.
- A program checked the rule and the lock's arithmetic for every possible input within [stated bounds](../crates/firebreak-proofs/README.md).
- Of 912 real loans at three pools, 17 to 27 December 2026, 760 were repaid in the same transaction. The price check would have passed 874. The other 38 it could not judge, and the lock would refuse those: 38 of the 52 plain loans at YieldBlent, whose price contract always answers 1 for USDC. [How](../eval/real-loans/README.md).
- About every hour a program judges each new loan at the two pools that lend with the lock's price rule, and publishes the answer: [the log](https://github.com/Dakshhhhh-ops/firebreak/tree/mainnet-log), [how it works](../eval/real-loans/README.md#the-public-log-of-new-loans). The pools don't use the lock, and each loan is judged after it happened. Quiet hours show only that honest loans pass. `node eval/real-loans/log.ts count` counts it again, and `node eval/real-loans/log.ts check` judges the last loans again.
- We ran the price rule with [98 settings](../eval/settings/README.md) on data we already knew. All refuse February's three loans, and 93 pass as many real loans as ours. 53 did better than ours there, because they are closed less. This is no new evidence that the rule works.
- On 28 December, 08:36 UTC, ten simulated visitors finished every step that the judge guide had then. They are browser programs on Linux, run by us, not real phones. Two rounds passed by our own rules, [the six before did not](../scripts/ten-visitors/README.md).
- Our [copy of a real pool](https://firebreak-stellar.vercel.app/#/copy) in the browser and Stellar's own host gave the same answers in [52 stories with 919 calls](../eval/browser-tests/README.md#the-copy-of-a-real-pool). Prices, signatures and the insurance fund were simulated on both sides. We didn't compare fees, limits or events.
- The [browser test](https://firebreak-stellar.vercel.app/#/test) gave the same answers as [Stellar's own host](../eval/browser-tests/README.md) in 102,000 random cases. Fees and limits weren't compared. With 10,000 random tries, in [our run](https://firebreak-stellar.vercel.app/#/test/2026-10000) none of 4,545 lies that the lock should stop got through. At its known limits 598 of 1,364 did, and it refused 94 of 4,091 honest loans.
- [Famous thefts, run again](https://firebreak-stellar.vercel.app/#/famous): 16 of the 20 largest have prices to replay. The contract that judges prices, not the whole lock, refuses 14, 4 of them only in part, and lets 2 through.
- [3,511,634 simulated loan requests](../eval/big-tests/README.md) got the answer that our arithmetic had predicted. That isn't as many different attacks, and the lock ran from its source, not from the built file.
- The lock before the current one, with that rule: we [planted](WORST-PRICE.md#how-we-tested-it) 94 mistakes in its code by hand, and our tests caught all 94.
- Five tools of others: 227 findings. We fixed 35 and left 192, for [reasons](OUTSIDE-CHECKS.md) nobody outside has checked.
- Until 12 January 2027 a program attacks two test pools, with and without the lock, about every five minutes. [The count](https://github.com/Dakshhhhh-ops/firebreak/tree/attack-log), [how it works](ATTACK-LOG.md).

**Would it have stopped February?** In a test afterwards, yes. The token's issuer seems to write its own price on Stellar every five minutes. With that as the second price, the lock refuses at the two false rounds and [lends again five minutes later](../eval/second-sources/README.md#the-token-of-february). We chose that source after the event, and a single key writes it.

YieldBlox read Reflector's feed. Since 22 December 2026, by its public code, a price [moves by at most 2% for each minute of the feed's timeframe, 10% a round on its 5-minute feeds](https://github.com/reflector-network/reflector-node/commit/cb138a3). In our test a plain pool still paid too much [after 10 to 20 minutes](../eval/second-sources/README.md#a-feed-that-climbs-and-two-that-climb-together), and the lock with an honest second price refused all 69 rounds. We don't know if every feed has that limit.

**What the hourly ceiling costs honest people.** It looks at no price. At 5% of what lenders had, it would have refused 45 of 264 real requests. Anybody can use it up, and then new loans wait an hour or two. [More](DOOR.md#what-a-ceiling-costs-honest-people).

**On copies of the two pools that lend.** We put the lock into copies of both and repeated 842 real loans. 742 were repaid in the same transaction. Of the other 100, an hourly ceiling of 5% refused six. At a false price the lock refused every asset. [The rehearsal](REHEARSAL.md) ran on a test machine with simulated signatures, and neither team had a part in it. At a pool like Fixed v2.1 the lock would cost [about 282 XLM ($32) a year](../eval/lock-bill.md).

**Where the whole lock fits.** On Blend's or BLNT's code. Of the 15 opened pools we found, 10 opened in 2026, 6 of them on Precept's code, where it doesn't fit whole. [Pool by pool](WHO-NEEDS-IT.md#which-lock-fits-which-pool).

## More commands

The best are in the [judge guide](JUDGE-MORE.md#claims-to-check). These need the same folder. The ones in Rust also need [rustup](https://rustup.rs), and the first of them has to compile.

| Command | What you see | Time |
|---|---|---|
| `node scripts/blend-hashes.ts` | The code hash of every Blend contract in our test records, read from testnet, beside the hash Blend publishes. It fails on a mismatch ([docs/BLEND-HASHES.md](BLEND-HASHES.md)) | about a minute |
| `node scripts/attack-log.ts count`, then `node scripts/attack-log.ts check` | Every round of [the attack log](https://github.com/Dakshhhhh-ops/firebreak/tree/attack-log) counted again, then the last three compared with the network | 15 s |
| `cd examples && npm ci && node borrow-through-the-door.ts` | Blend's own toolkit borrows at both pools. This script changes in two lines. Blend's own web app needs [120 lines in 5 files](../examples/blend-ui/README.md), or 8 added lines with [our library of 201 lines](../packages/adapter/README.md) | About 100 s, and 40 more for the install |
| `node eval/real-loans/recompute.ts` | `912 real loans: the price check would have passed 874. The other 38 it could not judge, and the lock would refuse those.` 760 of the 912 were repaid in the same transaction. The ones it could not judge are 38 of the 52 plain loans at YieldBlent, whose price contract always answers 1 for USDC. [How it was done](../eval/real-loans/README.md) | 1 s |
| `node scripts/same-pool-code.ts` | `SAME pool code`: our test-network pool runs the very code that Blend's own pool factory on the main network gives every pool it opens, both read from the ledger. [The claim, and how to check it by hand with the Stellar CLI](../CLAIMS.md#the-lock) | A few seconds |
| `node scripts/ttl.ts` | Every demo contract on the test network, with its code and stored data: the ledger where each one ends and the date that is, an estimate from the usual time between ledgers. It flags any that ends too soon. [The rent we paid](../deployments/testnet-ttl.json) | |
| `cargo test --locked -p firebreak-door` | The lock's tests, on Blend's pool code from the main network. [What we tried](DOOR-ATTACKS.md) | 2 to 3 minutes on GitHub's machines, once built |
| `cargo test --locked -p firebreak-core -p firebreak-guardian -p firebreak-policy -p thin-market-oracle` | The same for the emergency stop | 2 minutes there, with the build |
| `cargo run --locked -q -p firebreak-watcher -- replay-feed` | February's prices through the bot. It calls the stop 328 seconds before the first of the three loans | 2 s once built |
| `cargo run --locked -q -p firebreak-watcher -- summary` | Our watch of Fixed v2.1. No alarm, but most of it was read back later. Of the 3,105 rounds until 27 December 2026, 14:20 UTC, we saw 93 live | 1 s once built |

`recompute.ts` and the two commands of the watcher work offline.

The proof no longer depends on testnet's history: every testnet transaction the pages and `deployments/*.json` name is kept in `deployments/evidence`, and `node --test scripts/evidence.test.ts` hashes each saved envelope again and checks the saved results against the claims, without the network.
<!-- checked:end -->

## Test counts · 26 to 28 December 2026 (UTC)

These results cover the incident journal, watcher, Resilience Lab, market evidence, risk dashboard, governance review, native adapter and the rest of the workspace. Run from the repository root on a clean checkout with the pinned Rust toolchain and Node 22.18 or newer. The table is counted from [GitHub's run of 28 December](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52376506280) on Linux. The operational checks ran on Windows with Rust 1.100.1, Stellar CLI 30.0.1 and Node 24.

| Suite | Passed | Other |
|---|---:|---|
| Rust workspace | 405 | Two are ignored on purpose: one sends a testnet transaction, one needs the price contract of BLNT Fixed and runs in [second pool](https://github.com/Dakshhhhh-ops/firebreak/actions/workflows/evidence-second-pool.yml) |
| Studies in eval, and one script | 58 | Their saved results are what their saved data gives |
| TypeScript SDK | 180 | Type check passed |
| Pool census | 84 | Type check passed |
| Web | 336 | Type check and production build passed |
| Library for apps | 24 | Type check passed |
| Total | 1,087 | Zero test failures |

Of the Rust tests, 91 are the lock's and 71 the switch's. The lock with the worst-price rule ran those 91 and 26 more, 117 in all, on these dates. The table leaves these 26 out. Lock v3's count today is 135 passing lock tests, in [CLAIMS.md](../CLAIMS.md#the-lock). The operational checks below are from 26 December. Six adapter tests and one governance review test also passed against compiled Soroban WASM. Each test counts once in the workspace total. The browser checks, offline demo and read-only RPC checks are separate. Rust formatting and Clippy with warnings denied both passed.

## Reproduce

```sh
cargo fmt --all --check
cargo test --locked --workspace
cargo clippy --locked --workspace --all-targets -- -D warnings
cargo run --locked -q -p firebreak-watcher -- replay-feed
npm ci --prefix packages/sdk
npm test --prefix packages/sdk
npm run typecheck --prefix packages/sdk
npm ci --prefix packages/census
npm test --prefix packages/census
npm run typecheck --prefix packages/census
npm ci --prefix packages/web
npm test --prefix packages/web
npm run build --prefix packages/web
npm run test:resilience --prefix packages/web
npm run test:story --prefix packages/web
node scripts/proof-table.ts --check
```

For the browser commands use Playwright Chromium or set BROWSER_CHANNEL to chrome for an installed Google Chrome. `test:story` also needs Safari's engine: run `npx playwright install webkit` in packages/web. The browser suite starts the built site on loopback and blocks external requests. It exercised all ten lab scenarios, timing and reset, the three price rows, six depth bands, limits, source details, evidence download, historical replay and local failover at widths of 1280 and 375 pixels.

The checks of the [six-step walkthrough](https://firebreak-stellar.vercel.app/#/stop) (`test:story`) go through six recorded chapters at widths of 360, 390, 768, 1024, 1440 and 1920 pixels. They check keyboard navigation, reduced motion, playback, the receipt URLs and responsive controls. They use only local files. `npm run capture:story --prefix packages/web` runs them and records [the picture](img/dry-run.gif) again. The separate proof table check compares the numbers of the README, the judge guide, [WHO-NEEDS-IT.md](WHO-NEEDS-IT.md) and the parts of other pages between `checked` marks with their sources, and follows every link between our pages.

## Operational checks

- **Restart and reconciliation.** Two read-only processes used the same SQLite file. The first stored seven testnet incidents. The second reached checkpoint 7 without repeating notices. The offline report listed seven closed incidents and zero pending notices. [Repeat the restart check](OPERATIONS.md#inspect-testnet-without-a-signing-key).
- **Watcher failover.** Two watcher instances alternated outages for 20 local cycles. The test checked restrictions, duplicate suppression, recovery and borrowing after recovery with Blend WASM. [Reproduce the measurements](OPERATIONS.md#reproduce-historical-and-local-evidence). The instances shared a single test process.
- **Review and isolation.** The review test rejected unauthorized writes and preserved the incident. An adapter-configured test pool refused the USTRY-backed loan while another borrower received 10 USDC against XLM. [Repeat the compiled WASM tests](https://github.com/Dakshhhhh-ops/firebreak/blob/experiments/experiments/README.md#how-they-work-and-how-to-run-them), on the `experiments` branch.

The recorded mainnet market capture was a separate read-only operation at ledger 66205231. No wallet signing, deployments, public load tests, or live governance actions were performed. Tests do not establish production throughput, audit status or coverage of every possible Blend operation.
