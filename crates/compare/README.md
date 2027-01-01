# firebreak-compare

Three equal Blend pools in the same stories: plain, with a guarded price feed, and with the door. All people in it are simulated. The rules were written before the first run: [eval/compare/RULES.md](../../eval/compare/RULES.md), and `RULES-THREE.md` next to it for a feed of three sources. What it shows: [docs/WHY-NOT-A-FEED.md](../../docs/WHY-NOT-A-FEED.md).

**What it uses, and why:** the real contracts, not copies: the earlier lock (`firebreak-door` without default features, the build `eval/compare` was run on), `firebreak-policy` and `firebreak-core`; the test feeds in `contracts/fixtures`; and the recorded rounds of [`backfill`](../backfill). Where it sits among the other parts: [docs/CODE-MAP.md](../../docs/CODE-MAP.md).

## Run

| Command | Prints |
|---|---|
| `make compare` | `eval/compare/results.json` |
| `make compare-three` | `eval/compare/three.json` |
| `make compare-past` | `eval/compare/past.json` |
| `FIREBREAK_WASM_DIR=deployments/wasm cargo run --locked --release -p firebreak-compare -- costs` | What one loan costs in each design (needs the built contracts) |

## Files

| File | Job |
|---|---|
| `src/lib.rs` | The runs and their JSON |
| `src/prices.rs` | The recorded prices and the stories made from them |
| `src/world.rs` | One pool, its people, and the rounds they live through |
| `src/past.rs` | The majority feed with older prices, for this simulation only |

## Test

```sh
cargo test --locked --release -p firebreak-compare
```
