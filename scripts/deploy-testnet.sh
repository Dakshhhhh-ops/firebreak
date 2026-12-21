#!/usr/bin/env bash
# Brings up Blend v2 with test tokens on Stellar testnet, a main pool with a test price feed and a sandbox pool
# that anyone can attack, each with its own Firebreak guardian and policy engine.
# Safe to run again: finished steps are skipped. --fresh rebuilds the contract WASMs and starts over (use it
# after a testnet reset or a contract change); the old record moves to deployments/archive/.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -d packages/sdk/node_modules ] || (cd packages/sdk && npm ci)

wasm="${FIREBREAK_DEPLOYMENTS:-deployments}/wasm"
if [[ " $* " == *" --fresh "* ]] || [ ! -f "$wasm/firebreak_policy.wasm" ]; then
  command -v stellar >/dev/null || { echo "stellar-cli 30 is needed to build the contracts: https://github.com/stellar/stellar-cli/releases" >&2; exit 1; }
  for p in firebreak-guardian firebreak-policy thin-market-oracle; do
    stellar contract build --package "$p" --out-dir "$wasm"
  done
fi
node scripts/deploy.ts "$@"
[ -n "${FIREBREAK_DEPLOYMENTS:-}" ] || node packages/sdk/src/proposal-cli.ts # the example calldata names the deployed guardian
