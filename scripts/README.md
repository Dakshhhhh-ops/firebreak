# What each script is for

Run everything from the root of the repository, with Node 22.18 or newer and after `npm ci --prefix packages/sdk`. The first lines of each file say how to call it. "The door" in a name is the lock.

## Try the lock

On Stellar's test network, with new wallets and no key of ours.

| Script | What it does |
|---|---|
| [demo.ts](demo.ts) | The whole story in one command, `node demo.ts` at the root (or `npm run demo`); [the last recorded run](../deployments/testnet-demo-run.json) took about 74 s. Six new Friendbot wallets; the test price sources of two pools already on the test network lie; the pool without a lock pays the thief, the same request to the pool with lock v3 is refused (#8, NotCovered), and an honest loan through lock v3 goes through. Prints each step with its stellar.expert link and ends with one line, "$X taken without the lock, $0 with it", summed from the transactions. The root `demo.ts` first checks for the Stellar SDK and says to run `npm ci --prefix packages/sdk` once if it is missing. `--record` writes [the run](../deployments/testnet-demo-run.json) and saves each transaction in `deployments/evidence`; the job `demo` of `.github/workflows/full-install.yml` runs it on GitHub |
| [demo-lib.ts](demo-lib.ts), [demo.test.ts](demo.test.ts) | Its sums: XLM out of a pool from a transaction's token transfers, in dollars, and the result line. The test reads the three transactions of the recorded run from `deployments/evidence`. Offline |
| [try-worst-price.sh](try-worst-price.sh) | Every price source of two equal pools lies at once. One pool has the 28 December lock (earlier lock, still running), the other the lock before it |
| [try-door.sh](try-door.sh) | February's attack in five ways on two equal pools, one with the lock |
| [new-pool.ts](new-pool.ts) | Opens a new Blend pool with the lock in charge. `--plan` lists the calls for the main network and sends nothing |
| [install-lock.ts](install-lock.ts) | Puts the lock in front of a pool on Blend's code on the test network in one command, and `--remove` takes it out. `--dry-run` prints the calls and sends nothing. A real run needs `--owner-delay <seconds>`, or `--no-owner-protection-test-only` (a loud warning; test pools only), and is refused without one. `--owner-delay <seconds>` makes a new [owner-delay](../contracts/owner-delay/src/lib.rs) the lock's owner, so its rules and the install wait the delay; the policy engine's settings still change at once ([the run](../deployments/testnet-install-lock-owner-delay.json)) |
| [mainnet-dryrun.ts](mainnet-dryrun.ts) | Asks mainnet, as each real pool's admin, whether it would accept the calls that install the lock, and what they cost: simulations only, nothing signed or sent. Writes `eval/mainnet-dryrun/<ledger>/`; [docs/MAINNET-DRYRUN.md](../docs/MAINNET-DRYRUN.md) |
| [mainnet-dryrun.test.ts](mainnet-dryrun.test.ts) | Fails if the dry run ever names a way to send or sign |
| [mainnet-prepare.test.ts](mainnet-prepare.test.ts) | Checks its XLM sums, the mainnet contract addresses and the wasm hashes, Blend's pool address, the order of option B's rounds, and fails if it ever names a way to sign or send |
| [mainnet-prepare.ts](mainnet-prepare.ts) | Prepares, and never sends, the first real mainnet step for `--source <your account>`: the engine and lock v3 code uploaded, your own engine, and a lock installed on no pool. Simulates each on mainnet with your sequence number, prints its fee in XLM and the total, writes it unsigned to `mainnet-prepared/` and prints the `stellar tx sign … \| stellar tx send` command for it. `node --test scripts/mainnet-prepare.test.ts` checks the arithmetic and that it never signs or sends. `--option b` adds a tiny Blend pool of your own on Blend's v2.1 factory with the lock on it, prices each call (the later ones from our testnet runs of the same calls), and says why it can't lend without a backstop deposit and how big that has to be. B is stateful: each run reads the network and writes the next round of unsigned transactions; run it again after they land until it prints `done: the pool's admin is the lock`. `--network testnet` does the same on the test network |
| [mainnet-rehearsal.ts](mainnet-rehearsal.ts) | The full install on testnet (`.github/workflows/full-install.yml` runs it). `--network testnet` only, with our own stand-in factory and backstop, not Blend's, so it does not prove the mainnet steps: a new Friendbot account plays you and loops mainnet-prepare.ts `--option b` (prepare, sign, send, again) until the lock holds the pool, reads back the pool's admin, the lock's pool, the engine's policies and min_collateral, then pays the backstop and borrows past the lock and through it ([the run](../deployments/testnet-mainnet-rehearsal.json)) |
| [test-pool.ts](test-pool.ts) | Opens a bare Blend pool in Setup on the test network, for install-lock.ts to try on |
| [testnet-feeds.ts](testnet-feeds.ts) | Which price feeds of others on the test network the price check for any app could use. Offline from `eval/testnet-feeds.json`; `read` reads them again and sends nothing |
| [pool-test.ts](pool-test.ts) | Tests a pool that you plan: what it does when its price stops, is old, falls or lies |
| [ten-users.ts](ten-users.ts) | Ten simulated users in one pool with the lock |
| [coverage.ts](coverage.ts) | The lines and regions of each contract that the contract tests reach, from `cargo llvm-cov`, and the floor for the lock's lines; run by `.github/workflows/evidence-coverage.yml` |
| [try-twins.sh](try-twins.sh) | February's attack on two equal pools, one with the emergency stop |

## Lender alarm

Read-only, on real mainnet data. It only warns; the webhook is a URL that you give, and nothing else is sent.

| Script | What it does |
|---|---|
| [packages/cli/src/watch.ts](../packages/cli/src/watch.ts) | `npx firebreak-check watch <pool> [--address G...] [--webhook URL]`, or from a clone `npm install && npm run build` in packages/cli, then `node dist/cli.mjs watch …`: reads the pool's prices every 15 s, runs the lock's frozen rule, prints a line per price round, and on a refusal prints ALERT and POSTs short JSON to your own webhook. `--address` shows what that address supplied to the pool and its dollar value. Logic in [alarm.ts](../packages/cli/src/alarm.ts), tests on recorded rounds in [watch.test.ts](../packages/cli/test/watch.test.ts) |
| [examples/lender-alarm.yml](../examples/lender-alarm.yml) | A GitHub Actions file to copy into your own repository: every 10 minutes it runs `watch --once --json` and opens an issue in that repository on a refusal |

## Check our records

| Script | What it checks |
|---|---|
| [verify.sh](verify.sh) | Every contract, file and transaction we recorded, against the network. The checks are in [verify.ts](verify.ts) and [verify/](verify) |
| [claims-summary.ts](claims-summary.ts) | The last line of verify-claims.ts and its exit code: a check that GitHub's hourly limit kept from running is skipped, not failed |
| [claims-summary.test.ts](claims-summary.test.ts) | Checks that a skip keeps the count whole and exits 0, and that a fail exits 1 |
| [verify-claims.ts](verify-claims.ts) | Every transaction and contract that README, JUDGE and CLAIMS name, read again from the network and held against the records. No key, no install. `--offline` reads the testnet transactions from deployments/evidence instead |
| [evidence.test.ts](evidence.test.ts) | Every testnet transaction the pages and records name is saved in deployments/evidence, its envelope hashes to it, and its saved result is what they say. Offline |
| [same-pool-code.ts](same-pool-code.ts) | Reads our test-network pool's code hash and the `pool_hash` that Blend's main-network pool factory v2 keeps, and says whether they are the same. Read-only, no key |
| [newcomer.ts](newcomer.ts) | A robot opens the site as a newcomer, attacks the two test pools, and asks the network whether the page told the truth |
| [site-check.ts](site-check.ts) | Every hour a robot opens the site as a brand-new visitor and presses "Play it all": passes on "$0 stolen" with both honest loans lent. One line per run, with the seconds it took, to `site-check.jsonl` on branch `site-check` |
| [verify-tamper.ts](verify-tamper.ts) | That `verify.ts` notices false changes in the records |
| [proof-table.ts](proof-table.ts) | Every number of README and JUDGE against its source, and every link between our pages. Without `--check` it writes the tables |
| [test-count.sh](test-count.sh) | Counts the tests of `make test` from the test programs (`cargo test -- --list`, `vitest list`, node:test's own count) for the README's badge. `.github/workflows/evidence-test-count.yml` runs it on main and writes the branch `test-count` |
| [compare-table.ts](compare-table.ts) | The tables that compare the lock with a feed |
| [outside-checks.ts](outside-checks.ts) | That each finding of an outside tool has an answer, and that the tools read the contracts as they are |
| [mutants/](mutants) | That a test notices each mistake we put into the contracts |
| [planted-bugs/](planted-bugs) | That a test notices each mistake that cargo-mutants and Stryker can make, and the check of that count |
| [browser-tests/](browser-tests) | The site's "Run our tests" from the command line, and against Stellar's own host |
| [ten-visitors/](ten-visitors) | Ten simulated visitors on the site, in real browsers |
| [apply-order.ts](apply-order.ts) | The order of transactions inside real ledgers |
| [count-model-run.sh](count-model-run.sh) | The long run beside a second program, counted again |
| [update-json.test.ts](update-json.test.ts) | The helper that writes the records |
| [ttl.ts](ttl.ts) | Until when the test network keeps each demo contract, its code and its stored data, as estimated dates; flags any that end before 15 January 2027. Reads only. With `--extend`, [evidence-ttl.yml](../.github/workflows/evidence-ttl.yml) pays the rent from a new friendbot account and writes `deployments/testnet-ttl.json` |
| [through-the-lock.test.ts](through-the-lock.test.ts) | docs/INTEGRATE.md quotes examples/through-the-lock.ts as it is, so the doc and the testnet run can't drift. Offline |
| [ttl.test.ts](ttl.test.ts) | How the rent payments are split into transactions, and that lock v3 is on the list |
| [install-lock.test.ts](install-lock.test.ts) | install-lock.ts refuses an owner with no delay unless `--no-owner-protection-test-only` asks for it; a dry run warns. Offline |

## Where the numbers come from

They only read, and most need no network.

| Script | Which numbers |
|---|---|
| [market-facts.ts](market-facts.ts) | The table of pools and costs in docs/WHO-NEEDS-IT.md |
| [february-repaid.ts](february-repaid.ts) | What February's lenders got back |
| [one-position.ts](one-position.ts) | How much of Fixed v2.1 belongs to one account |
| [../packages/census/src/dollars.ts](../packages/census/src/dollars.ts) | What the two pools that lend today hold at one ledger. `npm run verify` in packages/census rebuilds it offline |
| [feed-repeats.ts](feed-repeats.ts) | How often a feed repeated its last price |
| [missing-rounds.ts](missing-rounds.ts) | How long a feed would have been short of earlier prices |
| [inside-picture.ts](inside-picture.ts) | The README's picture of one refused loan from the inside |
| [race-report.ts](race-report.ts) | The races in docs/RACE.md, from the rounds of [race-lab.ts](race-lab.ts) |
| [forward-score.ts](forward-score.ts) | The score of the test in eval/forward |
| [measure-watcher.mjs](measure-watcher.mjs) | The local measurement of the emergency stop's bot |
| [worst-price-night.ts](worst-price-night.ts) | A night of random calls against the worst-price rule |

## What we ran to make the records

These write to `deployments` or to a log. You don't need them.

| Script | What it made |
|---|---|
| [door.ts](door.ts), [switch.ts](switch.ts), [worst-price.ts](worst-price.ts) | The pools with the lock, with the lock and the switch, and with the worst-price rule. `worst-price.ts deploy --code deployments/wasm/firebreak_door_v3.wasm --only v3`, then `story --only v3`, made the pair of lock v3 |
| [deploy-testnet.sh](deploy-testnet.sh), [deploy.ts](deploy.ts), [scenario-testnet.sh](scenario-testnet.sh), [scenario.ts](scenario.ts), [twins.ts](twins.ts) | The pools with the emergency stop |
| [any-app.ts](any-app.ts) | Two sample vaults for the page `#/app`, one with our price check |
| [multisig-owner.ts](multisig-owner.ts) | A fresh lock v3 whose owner is a 2-of-3 multisig account, and the same `set_rule` with one signature (fails) and two (passes). New keys every run, none saved. Writes `deployments/testnet-multisig-owner.json`; `.github/workflows/evidence-multisig-owner.yml` runs it by hand |
| [owner-delay.ts](owner-delay.ts) | A fresh lock v3 whose owner is `contracts/owner-delay`, with a 2-of-3 multisig admin: a `set_rule` queued with one signature (fails) and two (passes), run at once (fails) and after the delay (passes). New keys every run, none saved. Writes `deployments/testnet-owner-delay.json`; `.github/workflows/evidence-owner-delay.yml` runs it by hand |
| [owner-delay-freeze.ts](owner-delay-freeze.ts) | `contracts/owner-delay` on real pools: two fresh Blend pools, each offering its admin role to a fresh lock v3 owned by a fresh owner-delay, one 2-of-3 multisig admin for both. The install queued with one signature (fails) and two (passes), run at once (fails) and after the delay (passes). On the first pool `freeze(2)` with one signature (fails) and two (passes, the pool reads status 2) and a looser `freeze(0)` (fails); nothing lifts it. On the second a queued `give_back` to the multisig, run at once (fails) and after the delay (passes), then the multisig takes the role. New keys every run, none saved. Writes `deployments/testnet-owner-delay-freeze.json` |
| [owner-delay-v3.ts](owner-delay-v3.ts) | Version 3 on a fresh test pool with a fresh 2-of-3 admin, through `install-lock.ts --owner-delay`: the engine's `set_policy` waits the delay, one signature fails, and a call after its grace fails ([the record](../deployments/testnet-owner-delay-v3.json)) |
| [owner-delay-v4.ts](owner-delay-v4.ts) | Version 4 on a fresh test pool, through `install-lock.ts --owner-delay`: a queued `set_admin` to a second fresh 2-of-3 fails at once and runs after the delay, then the old admin's queue fails and the new admin's `set_policy` runs ([the record](../deployments/testnet-owner-delay-v4.json)) |
| [reflector-testnet.ts](reflector-testnet.ts) | A sample vault whose first price source is Reflector's real test-network feed and the second our test feed: an honest loan, a loan when we made the second lie, and an honest one again. Writes `deployments/testnet-reflector.json` |
| [borrower-crash.test.ts](borrower-crash.test.ts) | The loan of borrower-crash.ts is healthy at the true price and can be liquidated at the false one, and its record shows a borrower who loses XLM without the lock and keeps it with lock v3. Offline |
| [liquidation-pair.ts](liquidation-pair.ts) | Two liquidation fills at lock v3, in front of its own test pool, with no change to the lock. Both test sources fall 20% together: a liquidator who keeps the debt goes through. Only one falls and the other contradicts it: the same fill is refused. Writes `deployments/testnet-liquidation-v3.json`. `check` reads both fills back from Horizon |
| [borrower-crash.ts](borrower-crash.ts) | A borrower in a false crash: two equal new test pools from one factory, one with lock v3 and one without, all wallets and price sources new. The same loan in both; only the pools' own source says XLM fell 20%. Without the lock a liquidator takes part of the borrower's XLM; through the lock the same fill is refused. Then the price comes back. Writes `deployments/testnet-borrower-crash.json`; `check` reads the record offline. `borrower-crash.test.ts` checks the loan's health at both prices and the record |
| [reflector-lock.ts](reflector-lock.ts) | A new instance of the 28 December lock's code in front of a new pool on Blend's code, whose first price source is Reflector's real test-network feed and the second our test feed: an honest loan, a loan when we made the second lie, and an honest one again. Makes what is missing, then runs the three loans with a new borrower each time. Writes `deployments/testnet-reflector-lock.json`. `--code firebreak_door_v3.wasm --sha256 5b65c0b3… --record testnet-reflector-lock-v3.json` does the same with lock v3, checked against its sha256: `deployments/testnet-reflector-lock-v3.json` |
| [blend-hashes.ts](blend-hashes.ts) | Reads from the test network the code hash of every Blend contract in our records, and of Blend's own, and compares each with the hash Blend publishes in blend-utils `testnet.contracts.json`. Exits 1 on a mismatch |
| [blend-hashes.test.ts](blend-hashes.test.ts) | Checks which record entries blend-hashes.ts counts as Blend's contracts, and its same / mismatch / not found verdict |
| [blend-factory.ts](blend-factory.ts) | A pool made by Blend's own testnet factory, lock v3 put in front by `install-lock.ts`, then an honest deposit, a borrow at a false price and an honest borrow through the lock. Writes `deployments/testnet-blend-factory.json` |
| [independent-check.ts](independent-check.ts) | Two equal pools that read a price source of ours; it lies. The pool without the lock pays, the one with lock v3 refuses because Reflector's real test-network feed, its second source for XLM, disagrees. Writes `deployments/testnet-independent-check.json` |
| [proof.ts](proof.ts) | `npm run proof`: asks the chain for every transaction, contract and hash linked in README.md and prints ok or fail for each. No key, no install |
| [proof-live.ts](proof-live.ts) | The live proof job: compares the deployed lock's code hash on chain with the record and the saved file, then runs one lie and one honest loan through the site. Writes to branch `proof-live` |
| [mainnet-replay-log.ts](mainnet-replay-log.ts) | Every few hours, the lock's price check on real mainnet data, read-only: runs `node eval/mainnet-replay/replay.ts --fetch` and writes the time of the read, the rounds and the false refusals to branch `mainnet-replay-log` (`summary.json`, `badge.json`). A server that doesn't answer is written down, the job stays green |
| [mainnet-replay-log.test.ts](mainnet-replay-log.test.ts) | Tests of that job: a server that doesn't answer is written down and stays green, a fault of ours fails, the badge shows the last read |
| [memory-feed-testnet.sh](memory-feed-testnet.sh) | The memory feed on the two test feeds of those vaults, asked at honest prices, with both lying and with one lying |
| [through-the-lock.ts](through-the-lock.ts) | By hand (evidence-keep-v3-fresh.yml), a new friendbot wallet runs the snippet of docs/INTEGRATE.md: Blend's `submit` through lock v3 is Done, the same request straight to its pool is refused with #1224. Records deployments/testnet-through-the-lock.json |
| [keep-v3-fresh.ts](keep-v3-fresh.ts) | Every 30 min (evidence-keep-v3-fresh.yml), and every 4 min while evidence-keep-v3-loop.yml runs (each run lasts almost 6 hours and starts the next, until 31 January 2027), `stage(false)` on lock v3's two test feeds from a new wallet: the fixed test price, not the mainnet price, so the live answer on #/rob is about the price and not its age. `stale` once records lock v3's refusal of an honest loan at old prices |
| [own-pool.ts](own-pool.ts), [pool-settings.ts](pool-settings.ts), [fresh-prices.ts](fresh-prices.ts) | What the site's test pools share, their settings, and their prices |
| [attack-log.ts](attack-log.ts), [worst-price-log.ts](worst-price-log.ts), [wall-of-thieves.ts](wall-of-thieves.ts), [attack-job.sh](attack-job.sh) | The logs of attacks, and their job |
| [forward-anchor.ts](forward-anchor.ts), [forward-record.ts](forward-record.ts), [forward-job.sh](forward-job.sh) | The record of real prices for eval/forward |
| [mainnet-log-job.sh](mainnet-log-job.sh) | The hourly log of real loans |

Shared code: [lib.ts](lib.ts), [door-lib.ts](door-lib.ts), [pool-test-lib.ts](pool-test-lib.ts), [forward-lib.ts](forward-lib.ts), [evidence.ts](evidence.ts), [update-json.ts](update-json.ts), [outage.ts](outage.ts), [attack-picture.ts](attack-picture.ts), and the parts of the ten users: [the rules](ten-users-model.ts), [the plan](ten-users-plan.ts), [the network](ten-users-chain.ts), [the count](ten-users-count.ts).

Settings: [tsconfig.json](tsconfig.json) type-checks this folder with the SDK's TypeScript (`cd packages/sdk && npm run typecheck:scripts`), and [.prettierrc.json](.prettierrc.json) is the same Prettier style as packages/web (`cd packages/sdk && npm run format:check`).
