#!/usr/bin/env bash
# Checks every contract ID, WASM hash and transaction in deployments/testnet.json against testnet, and in
# testnet-door.json and testnet-attack.json, the records of the pools with the price door.
# Exits 1 on any mismatch. --offline checks only the files and saved envelopes, for after a testnet reset.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -d packages/sdk/node_modules ] || (cd packages/sdk && npm ci)
exec node scripts/verify.ts "$@"
