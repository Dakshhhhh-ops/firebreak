#!/usr/bin/env bash
# Plays the incident on testnet with real transactions and records every hash. Can be run again.
# From nothing: scripts/deploy-testnet.sh --fresh && scripts/scenario-testnet.sh
set -euo pipefail
cd "$(dirname "$0")/.."
exec node scripts/scenario.ts "$@"
