#!/usr/bin/env bash
# Every price source of two equal pools on testnet lies at once. One pool has the lock with the worst-price rule, the other the lock before it. 3 to 4 minutes.
# Uses new wallets from friendbot. Needs Node 22.18 or newer and no key; saves nothing.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -d packages/sdk/node_modules ] || (cd packages/sdk && npm ci)
exec node scripts/worst-price-log.ts try
