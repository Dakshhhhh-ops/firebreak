#!/usr/bin/env bash
# Plays the incident on testnet with real transactions and records every hash. Can be run again.
#   scenario-testnet.sh           everything below in order, about 45 minutes, 30 of them the real recovery
#   scenario-testnet.sh bot       response time of the real bot, 5 runs (FIREBREAK_BOT=<path to firebreak-watcher>, or it is built)
#   scenario-testnet.sh story     main pool: Shadow, Active, freeze, refused borrow, exits. Leaves the pool frozen
#   scenario-testnet.sh recover   finishes the story. Safe to interrupt and start again
#   scenario-testnet.sh sandbox   the visitor's walkthrough. Independent of the main pool
#   scenario-testnet.sh status-admin  a pool controlled like Fixed v2.1: 4-of-7 hand-over, freeze, override, take-back
#   scenario-testnet.sh twins     two equal pools, one bad price, February's loans on both. Then an ordinary move
#   scenario-testnet.sh race 5    attacker against the real bot on the protected twin, 5 rounds (needs FIREBREAK_BOT)
#   scenario-testnet.sh price     fresh normal prices on every test feed, then a simulated loan on every pool. Needs no key
# sandbox can run while recover waits. Run the other phases one after the other.
# From nothing: scripts/deploy-testnet.sh --fresh && scripts/scenario-testnet.sh
set -euo pipefail
cd "$(dirname "$0")/.."
case "${1:-}" in
  twins) exec node scripts/twins.ts story ;;
  race) exec node scripts/twins.ts "$@" ;;
  price) exec node scripts/fresh-prices.ts ;;
esac
exec node scripts/scenario.ts "$@"
