#!/usr/bin/env bash
# What Reflector's deployed code hands out over a gap, how long a lie of every source then needs at the lock with the
# worst-price rule, and what a loan costs there.
#   bash eval/big-tests/feed.sh <empty folder> [folder with the built lock]
# The first folder takes the repo at the commit with the worst-price rule. The second is what
# `stellar contract build --locked --package firebreak-door --features worst-price --out-dir <folder>` makes there.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
bash "$here/contract.sh" prepare "$1"
tests=$1/contracts/firebreak-door/src/test
cp "$here/the-feed.rs" "$tests/the_feed.rs"
sed -i 's/^mod big;$/mod the_feed;/' "$tests/mod.rs"
rm "$tests/big.rs"
# The file of Reflector's release. The test compares its hash with that of the code that both mainnet feeds run.
curl -sSfL -o "$1/feed.wasm" "https://github.com/reflector-network/reflector-contract/releases/download/v7.1.0_reflector-pulse-contract_cli28.1.0/reflector-pulse-contract_v7.1.0.wasm"
sha256sum "$1/feed.wasm"
test=(cargo test --locked -q -p firebreak-door --features worst-price)
sweep() { BIG_HISTORY=$1 "${test[@]}" the_feed::how_long -- --nocapture; }
built=${2:-}
cd "$1"
"${test[@]}" the_feed::what -- --nocapture
echo "NATIVE the lock with the worst-price rule"
sweep 18
sweep 9
# The pool and the second source read Reflector's code as well. Then with a price adapter of mainnet between the feed and
# the pool, and with that pool's code.
echo "NATIVE all Reflector"
BIG_ALL_REFLECTOR=1 sweep 18
echo "NATIVE all Reflector, through an adapter"
FIREBREAK_POOL=blnt-v3 BIG_ALL_REFLECTOR=1 sweep 18
if [ "$built" ]; then
  # Only built files cost what a real loan costs. The deployed engine, with each of the two locks.
  sha256sum "$built/firebreak_door.wasm" deployments/wasm/firebreak_door.wasm
  mkdir both
  cp deployments/wasm/*.wasm both/
  cp "$built/firebreak_door.wasm" both/
  echo "BUILT the lock with the worst-price rule"
  FIREBREAK_WASM_DIR=$PWD/both sweep 18
  echo "BUILT all Reflector"
  BIG_ALL_REFLECTOR=1 FIREBREAK_WASM_DIR=$PWD/both sweep 18
  echo "BUILT all Reflector, through an adapter"
  FIREBREAK_POOL=blnt-v3 BIG_ALL_REFLECTOR=1 FIREBREAK_WASM_DIR=$PWD/both sweep 18
  cp deployments/wasm/firebreak_door.wasm both/
  echo "BUILT the lock without it"
  BIG_OLD_LOCK=1 FIREBREAK_WASM_DIR=$PWD/both sweep 18
fi
