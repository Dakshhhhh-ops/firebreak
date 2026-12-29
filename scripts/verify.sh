#!/usr/bin/env bash
# Checks every contract ID, WASM hash and transaction in deployments/testnet.json against testnet, and in
# testnet-door.json and testnet-attack.json, the records of the pools with the price door. From testnet-worst-price.json
# it checks the code of both locks, and the one request that the lock before paid and the new one refused. From
# testnet-lock-v3.json it checks lock v3 (5b65c0b3…) and the lock next to it (4da09276…), and every step of their story.
# Exits 1 on any mismatch. --offline checks only the files and saved envelopes, for after a testnet reset.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -d packages/sdk/node_modules ] || (cd packages/sdk && npm ci)
exec node scripts/verify.ts "$@"
