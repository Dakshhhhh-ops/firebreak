#!/usr/bin/env bash
# Brings up Blend v2 with test tokens and a test price feed on Stellar testnet, then Firebreak on top.
# Safe to run again: finished steps are skipped. --fresh rebuilds the Firebreak WASMs and starts over
# (use it after a testnet reset or a contract change); the old record moves to deployments/archive/.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -d packages/sdk/node_modules ] || (cd packages/sdk && npm ci)

if [[ " $* " == *" --fresh "* ]] || [ ! -f deployments/wasm/firebreak_policy.wasm ]; then
  command -v stellar >/dev/null || { echo "stellar-cli 30 is needed to build the contracts: https://github.com/stellar/stellar-cli/releases" >&2; exit 1; }
  for p in firebreak-guardian firebreak-policy; do
    stellar contract build --package "$p" --out-dir deployments/wasm
  done
fi
node scripts/deploy.ts "$@"
node packages/sdk/src/proposal-cli.ts # the example calldata names the deployed guardian
