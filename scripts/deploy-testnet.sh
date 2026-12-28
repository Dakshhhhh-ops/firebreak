#!/usr/bin/env bash
# Brings up Blend v2 with test tokens on Stellar testnet, a main pool with a test price feed and a sandbox pool
# that anyone can attack, each with its own Firebreak guardian and policy engine.
# Always builds the contracts from source, and stops if the build is not what deployments/wasm holds.
# Safe to run again: finished steps are skipped.
#   --fresh        starts over, after a testnet reset or a contract change; the old record moves to deployments/archive/
#   --update-wasm  puts this build into deployments/wasm first, after a contract change. Commit the files with the new record
# With the versions checked below, a build on Windows gives the same bytes in any folder. On Linux the policy engine
# and the test price feed get other bytes, so this script stops there.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -d packages/sdk/node_modules ] || (cd packages/sdk && npm ci)

# Other versions build other bytes.
stellar="$(stellar --version 2>/dev/null | head -n 1 || true)" rustc="$(rustc --version || true)"
[[ "$stellar" == "stellar 30.0.1 "* ]] || { echo "stellar-cli 30.0.1 is needed, found '${stellar:-none}': https://github.com/stellar/stellar-cli/releases" >&2; exit 1; }
[[ "$rustc" == "rustc 1.100.1 "* ]] || { echo "rustc 1.100.1 is needed (rust-toolchain.toml), found '${rustc:-none}'" >&2; exit 1; }

wasm="${FIREBREAK_DEPLOYMENTS:-deployments}/wasm"
out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
for p in firebreak-guardian firebreak-policy thin-market-oracle; do
  stellar contract build --locked --package "$p" --out-dir "$out"
done
if [[ " $* " == *" --update-wasm "* ]]; then
  mkdir -p "$wasm"
  cp "$out"/*.wasm "$wasm/"
fi
stale=0
for f in "$out"/*.wasm; do
  cmp "$f" "$wasm/${f##*/}" || stale=1
done
[ "$stale" = 0 ] || { echo "$wasm does not hold the build of this source, so nothing was deployed. If the build is the one you want, add --update-wasm" >&2; exit 1; }
sha256sum "$out"/*.wasm

node scripts/deploy.ts "$@"
[ -n "${FIREBREAK_DEPLOYMENTS:-}" ] || node packages/sdk/src/proposal-cli.ts # the example calldata names the deployed guardian
