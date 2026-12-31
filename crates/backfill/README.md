# firebreak-backfill

Recorded rounds of Reflector's Stellar-DEX feed, and the runs that chose and tested the thresholds. Every decision is `firebreak_core::decide`: there is no second copy of the rule here.

## Programs

Each prints one JSON file. The command is in the doc comment at the top of each file.

| Program | Prints |
|---|---|
| `calibrate` | `eval/thresholds.json`, chosen from `data/calibration.csv.gz` only |
| `evaluate` | `eval/results.json`: the thresholds on the holdout, the generated attacks and Blend's own check (`make eval`) |
| `evaluate_reference` | `eval/results-with-reference.json`, the same with an independent price added. Made after the holdout results |
| `fixed_example` | `eval/fixed-v2.1-example.json`. Example, made after the holdout |
| `etherfuse_example` | `eval/etherfuse-example.json`. Example, made after the holdout |
| `big_tests` | The totals of [eval/big-tests/RULES.md](../../eval/big-tests/RULES.md) |

`eval/thresholds.json` and `eval/results.json` are frozen: don't rerun the writers into them.

## Files

| File | Job |
|---|---|
| `src/lib.rs` | Loads the packed data, walks the rounds, opens and closes incidents |
| `src/attacks.rs` | Generated attacks: a real price series times a factor per round |
| `src/blend.rs` | Blend's own previous-round check, for comparison |
| `data/` | Packed recordings; `SHA256SUMS` holds their hashes |
| `fetch/` | Python scripts that fetched and packed `data/` |

## Test

```sh
cargo test --locked --release -p firebreak-backfill
(cd crates/backfill/data && sha256sum -c SHA256SUMS)
```
