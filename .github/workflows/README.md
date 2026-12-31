# The workflows

Eight workflows check the product. [CORE.md](../../CORE.md) says which folders are the product and which are evidence.

| Workflow | What it checks |
|---|---|
| [ci](ci.yml) | The contract tests, `cargo fmt` and `clippy`, the property tests, and the JavaScript: every number in the README against its source, lint and the package tests |
| [full-install](full-install.yml) | The full install on the test network: a fresh pool on Blend's code, the lock put in, a loan straight to the pool refused and one through the lock done. Its job `demo` runs `node demo.ts` from a fresh clone |
| [kani](kani.yml) | Kani proofs of the lock's checks around the frozen math: the worst-price check, the hourly ceiling, and the pool's status back at closed |
| [mainnet-copy](mainnet-copy.yml) | The deployed lock's wasm on a copy of mainnet state, read-only, nothing sent: an honest loan goes through, a false price is refused |
| [outside-checks](outside-checks.yml) | Tools written by other people (Scout, cargo audit, cargo deny, npm audit, CodeQL). A finding without an answer in [docs/OUTSIDE-CHECKS.md](../../docs/OUTSIDE-CHECKS.md) fails the run |
| [pages](pages.yml) | Every page of a copy of the site built in the run: accessibility, keyboard, small screens, reduced motion and console errors |
| [proof](proof.yml) | Every contract ID and transaction hash in README.md, looked up on the public Stellar network |
| [site-check](site-check.yml) | Every hour a robot opens the site as a new visitor and presses "Play it all for me" on `#/rob` |

## Evidence

The other 42 files start with `evidence-`. They re-check saved evidence and run the long-running logs. You don't need them to judge the product. Each line below is the file's `name:` and the first sentence of its first comment.

| Workflow | What it does |
|---|---|
| [evidence: any-app](evidence-any-app.yml) | The price check that any contract can use, docs/ANY-APP.md, and the two sample apps that use it. |
| [evidence: app-adapter](evidence-app-adapter.yml) | Does the library in packages/adapter let an app use a pool with the price door? First a small script, then Blend's own web app, github.com/blend-capital/blend-ui (MIT licence), at one fixed commit, with the library and packages/adapter/blend-ui/app.patch. |
| [evidence: attack-log](evidence-attack-log.yml) | Attacks our own two test pools every five minutes until 12 January 2027 and writes down every result. |
| [evidence: big-feed](evidence-big-feed.yml) | What the price feed's deployed code hands out when prices are missing, and what the lock makes of it. |
| [evidence: big-tests](evidence-big-tests.yml) | The big tests of eval/big-tests/RULES.md. |
| [evidence: browser-compare](evidence-browser-compare.yml) | The page "Run our tests" runs the deployed contract files on a stand-in for Stellar's network. |
| [evidence: browser-planted](evidence-browser-planted.yml) | Builds the locks with a planted mistake that the page "Run our tests" runs in the visitor's browser. |
| [evidence: compare](evidence-compare.yml) | The door against a guarded price feed. |
| [evidence: coverage](evidence-coverage.yml) | Which lines and regions of each contract the contract tests reach. |
| [evidence: explorer-source](evidence-explorer-source.yml) | Asks stellar.expert to match lock v3 on testnet (wasm 5b65c0b3…) to the evidence-same-code.yml run that rebuilt it from commit 7f3cb44 (run 52482353253, job "linux"). |
| [evidence: forward-2](evidence-forward-2.yml) | The second forward test, eval/forward-2/rule.json. |
| [evidence: forward-test](evidence-forward-test.yml) | Writes down every price round for the test in eval/forward/RULE.md until that test ends. |
| [evidence: keep-v3-fresh](evidence-keep-v3-fresh.yml) | Keeps lock v3's two test feeds younger than its ten-minute rule, so the live answer on #/rob is about the price, not its age. |
| [evidence: keep-v3-loop](evidence-keep-v3-loop.yml) | evidence-keep-v3-fresh.yml keeps lock v3's two test feeds fresh, but GitHub starts scheduled runs far less often than asked. |
| [evidence: long-searches](evidence-long-searches.yml) | Longer searches for a way past the lock than in `cargo test`. |
| [evidence: mainnet-log](evidence-mainnet-log.yml) | Judges every new loan at two real lending pools with the lock's price rule, every hour, and writes down the answers. |
| [evidence: mainnet-replay-log](evidence-mainnet-replay-log.yml) | The lock's price check on real mainnet data, read-only. |
| [evidence: multisig-owner](evidence-multisig-owner.yml) | The lock's owner as a 2-of-3 multisig account on the test network. |
| [evidence: mutants](evidence-mutants.yml) | Takes the mistakes in scripts/mutants/list.ts that have no result on the present code, puts them into the contracts one at a time, and checks that a test notices each. |
| [evidence: newcomer](evidence-newcomer.yml) | A robot of ours opens the site that is online with a new browser, attacks the two test pools as a visitor would, and asks the test network if the page told the truth. |
| [evidence: owner-delay](evidence-owner-delay.yml) | The lock's owner as a contract that makes changes wait, with a 2-of-3 multisig admin, on the test network. |
| [evidence: package](evidence-package.yml) | Runs the command for prices from an empty folder on the three systems, as a stranger would. |
| [evidence: planted-bugs-js](evidence-planted-bugs-js.yml) | The same as evidence-planted-bugs.yml for the TypeScript that builds or signs a transaction, reads a price or decides about one. |
| [evidence: planted-bugs](evidence-planted-bugs.yml) | Puts every mistake that cargo-mutants can think of into the contracts, one at a time, and checks that a test notices it. |
| [evidence: pool-test-action](evidence-pool-test-action.yml) | Our own action (action.yml), used as a stranger would. |
| [evidence: proof-live](evidence-proof-live.yml) | The live proof. |
| [evidence: proofs](evidence-proofs.yml) | Proves the rule and the arithmetic for every input within stated bounds. |
| [evidence: readers](evidence-readers.yml) | Reads who holds the address of a price feed on Stellar's main network, and who asked one for a price in the last 7 days. |
| [evidence: real-copy](evidence-real-copy.yml) | The page "Copy of a real pool" plays its stories on a stand-in for Stellar's network. |
| [evidence: record](evidence-record.yml) | Looks up every contract and transaction we publish on the test network again. |
| [evidence: rehearsal](evidence-rehearsal.yml) | Repeats the lock on copies of two real pools, from the public ledger entries in eval/rehearsal. |
| [evidence: same-code](evidence-same-code.yml) | Builds the five deployed contracts our test version of a guarded price feed and the sample vault from source, and compares them, byte for byte, with deployments/wasm. |
| [evidence: second-pool](evidence-second-pool.yml) | The price door and the switch on the deployed code of mainnet's second lending pool, BLNT Fixed, together with its status admin, its backstop and its price contract (vendor/README.md). |
| [evidence: ten-visitors](evidence-ten-visitors.yml) | Ten simulated visitors take the tour of JUDGE.md at the same moment, in real browsers. |
| [evidence: test-count](evidence-test-count.yml) | Counts the tests of `make test` with scripts/test-count.sh and puts the README's badge on the branch test-count. |
| [evidence: test-pools](evidence-test-pools.yml) | Keeps our pools on the test network usable. |
| [evidence: ttl](evidence-ttl.yml) | Pays the test network's rent for every demo contract, so nothing expires before judging. |
| [evidence: v3-mutants](evidence-v3-mutants.yml) | Planted mistakes on the code that the lock v3 changed. |
| [evidence: wall-of-thieves](evidence-wall-of-thieves.yml) | Counts what visitors of the site took out of the test pools, from the public record of Stellar's test network, and writes it to the branch wall-of-thieves. |
| [evidence: worst-price-log](evidence-worst-price-log.yml) | Every ten minutes until 12 January 2027 all price sources of two like test pools suddenly lie, one with the worst-price rule and one without. |
| [evidence: worst-price-night](evidence-worst-price-night.yml) | A night of random calls against the built lock with the worst-price rule. |
| [evidence: worst-price](evidence-worst-price.yml) | The price door with one more rule, the cargo feature `worst-price`. |
