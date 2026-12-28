#!/usr/bin/env bash
# February's attack in five ways on two equal pools on testnet, one with the price door and one without. 1 to 2 minutes.
# Uses new wallets from friendbot. Needs Node 22.18 or newer and no key; saves nothing.
# Ends with 0 if everything went as it should, and with 1 if an attack on the door was paid or something got in the way.
# If Stellar's test network is down, it says so, shows a run from before, marked as saved on every line, and ends with 75.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -d packages/sdk/node_modules ] || (cd packages/sdk && npm ci)
exec node scripts/door.ts try
