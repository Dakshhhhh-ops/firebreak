#!/usr/bin/env bash
# The stand-in of the page "Run our tests" against Stellar's own host, with the deployed contract files.
#   bash scripts/browser-tests/compare.sh <attacks|checks|real|edge|short> <seed> <first case> <last case, not included>
# real, edge and short are cases of eval/big-tests: BIG names its program. Prints one JSON line, fails if one answer or one stored value differs.
# Needs Node 24 and: cargo build --release --locked --manifest-path scripts/browser-tests/host/Cargo.toml
set -euo pipefail
cd "$(dirname "$0")/../.."
what=$1 seed=$2 from=$3 to=$4 draws=
if [[ $what != attacks && $what != checks ]]; then
  draws=$(mktemp); trap 'rm -f "$draws"' EXIT
  "$BIG" draw "$seed" "$to" "$what" 18 > "$draws"
fi
kind=$what; [ -z "$draws" ] || kind=big
node scripts/browser-tests/cases.ts "$kind" "$seed" "$from" "$to" ${draws:+"$draws"} |
  "${CARGO_TARGET_DIR:-scripts/browser-tests/host/target}/release/firebreak-browser-compare" packages/web/public/contracts/lock.wasm deployments/wasm/firebreak_policy.wasm vendor/blend-v2/pool.wasm |
  sed "s/^{/{\"kind\":\"$what\",\"seed\":\"$seed\",\"from\":$from,\"to\":$to,/"
