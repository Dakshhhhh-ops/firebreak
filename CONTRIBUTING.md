# Working on Firebreak

Found a way to get money past the lock? Tell us in [issue 2](https://github.com/Dakshhhhh-ops/firebreak/issues/2). [SECURITY.md](SECURITY.md) says what we already know.

## Where things are

| Folder | What is in it |
|---|---|
| `contracts/firebreak-door` | The lock, called `door` in the code |
| `contracts/firebreak-switch` | The same lock for pools that are already open. It stops less there. On the test network only |
| `contracts/firebreak-core` | The rule for a bad price. A library that the contracts, the bot and the evaluation share |
| `contracts/firebreak-policy`, `contracts/firebreak-guardian` | The owners' rules, and the emergency stop's hold on a pool |
| `contracts/fixtures`, `fixtures`, `vendor` | Our test price feed, recorded ledgers of February, and Blend's own files from the main network |
| `crates` | The bot (`watcher`), the evaluation on real prices (`backfill`) and February's replay (`replay-lab`) |
| `packages` | The TypeScript helpers (`sdk`), the reader of Blend's pools on the main network (`census`) and the website (`web`) |
| `scripts`, `deployments` | What we run on the test network, and what came of it |
| `eval` | Results, with the data and the command behind each |
| `examples` | An app that borrows through the lock, and the settings of a new pool |

[docs/README.md](docs/README.md#where-everything-is) says which rule is in which file. [docs/SPEC.md](docs/SPEC.md) has the full rules of the emergency stop, [docs/DOOR.md](docs/DOOR.md) those of the lock. [docs/VERIFICATION.md](docs/VERIFICATION.md) counts the tests.

## Test a change

You need Rust (`rust-toolchain.toml` picks the version) and Node 22.18 or newer. The contract tests run on Blend's real pool code.

```sh
make lock                                                                  # the current lock: its tests, then the file to deploy
cargo test --locked -p firebreak-door --no-default-features                # the earlier lock, before the worst-price rule
make test-contracts                                                        # all contracts, both locks
cargo fmt --all --check && cargo clippy --locked --workspace --all-targets -- -D warnings
make test-rust                                                             # the bot, the evaluation and the replay
make test-js                                                               # helpers, census and website
node scripts/proof-table.ts --check                                        # every number in the README against its source
npm run format --prefix packages/web                                       # the website's source in Prettier's style; ci runs format:check
```

Without `make` (Git Bash on Windows has none), copy the command from the [Makefile](Makefile). The first contract build takes a long time and needs a few GB of disk. If the lock's tests stop with "memory allocation … failed", run fewer at once: add `-- --test-threads=2`. Each command with what it prints: [docs/RUN-IT.md](docs/RUN-IT.md). GitHub runs all of this on every push. A change to a contract also starts [the build that compares the bytes](.github/workflows/evidence-same-code.yml), and `node scripts/mutants/run.ts door` shows whether the tests would notice [mistakes that we planted](scripts/mutants/README.md).

## Rules

- A number or a claim goes in only with the command, file or transaction that shows it, and gets a row in [CLAIMS.md](CLAIMS.md).
- `node scripts/proof-table.ts` writes the attack table, its picture and `docs/PROOF.md` from the records in `deployments`. Don't edit those by hand.
- `eval/thresholds.json` is the rule that was fixed before we tested it on unseen prices. It doesn't change.
- A contract that is on the test network doesn't change either. A new version gets a new address and new records.
- No keys in the repository. The scripts make their own test wallets or read a key from outside.
- Say what failed. Lost rounds, false alarms and misses stay in the results.
