#!/usr/bin/env bash
# What Reflector's deployed code hands out over a gap, and what the lock makes of it.
#   bash eval/big-tests/feed.sh <empty folder>    the folder takes the repo at the commit with the worst-price rule
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
bash "$here/contract.sh" prepare "$1"
lock=$1/contracts/firebreak-door/src/test
cp "$here/the-feed.rs" "$lock/the_feed.rs"
sed -i 's/^mod big;$/mod the_feed;/' "$lock/mod.rs"
rm "$lock/big.rs"
# The file of Reflector's release. The test compares its hash with that of the code that both mainnet feeds run.
curl -sSfL -o "$1/feed.wasm" "https://github.com/reflector-network/reflector-contract/releases/download/v7.1.0_reflector-pulse-contract_cli28.1.0/reflector-pulse-contract_v7.1.0.wasm"
sha256sum "$1/feed.wasm"
cd "$1"
test=(cargo test --locked -p firebreak-door --features worst-price)
"${test[@]}" the_feed -- --nocapture --test-threads=1
# Once more on built files, because only they cost what a real loan costs.
rustup target add wasm32v1-none
cargo build --locked --release --target wasm32v1-none -p firebreak-door --features worst-price
mkdir built
cp deployments/wasm/*.wasm built/
cp target/wasm32v1-none/release/firebreak_door.wasm built/
sha256sum built/firebreak_door.wasm
FIREBREAK_WASM_DIR=$PWD/built "${test[@]}" the_feed::how_long -- --nocapture
