#!/usr/bin/env bash
# The price address that remembers, on the test network: deploy it on the two test feeds of the any-app
# vaults, then ask it at honest prices, with both feeds lying at once, and with one lying.
# A new throwaway key from friendbot each time, nothing secret is written. Testnet only.
#   bash scripts/memory-feed-testnet.sh [built firebreak_feed.wasm]   (default: deployments/wasm/firebreak_feed.wasm)
set -euo pipefail
cd "$(dirname "$0")/.."
wasm=${1:-deployments/wasm/firebreak_feed.wasm}
rec=deployments/testnet-any-app.json
id() { node -e "console.log(require('./$rec').contracts['$1'].id)"; }
feed_a=$(id feed_a) feed_b=$(id feed_b) collateral=$(id collateral)
key="memory-feed-$(date +%s)"
stellar keys generate "$key" --network testnet --fund >/dev/null
net=(--network testnet --source "$key")
# The tx hash is in the CLI's explorer link.
tx() { "$@" 2>&1 | tee /dev/stderr | { grep -o -E 'tx/[0-9a-f]{64}' || true; } | tail -1 | cut -d/ -f2; }
# Each question is sent as a transaction, so its answer stays on the network: {"tx": ..., "answer": ...}.
ask() {
  local log; log=$(stellar contract invoke "${net[@]}" --send=yes --id "$feed" -- lastprice --asset "{\"Stellar\":\"$collateral\"}" 2>&1)
  printf '{ "tx": "%s", "answer": %s }' "$(printf '%s\n' "$log" | { grep -o -E 'tx/[0-9a-f]{64}' || true; } | tail -1 | cut -d/ -f2)" "$(printf '%s\n' "$log" | tail -1)"
}
stage() { tx stellar contract invoke "${net[@]}" --id "$1" -- stage --bad "$2"; }

hash=$(sha256sum "$wasm" | cut -d' ' -f1)
up=$(tx stellar contract upload "${net[@]}" --wasm "$wasm")
out=$(stellar contract deploy "${net[@]}" --wasm-hash "$hash" -- --feed "$feed_a" --second "$feed_b" --assets "[\"$collateral\"]" 2>&1 | tee /dev/stderr)
feed=$(printf '%s\n' "$out" | grep -o -E '^C[A-Z2-7]{55}$' | tail -1)
deploy_tx=$(printf '%s\n' "$out" | { grep -o -E 'tx/[0-9a-f]{64}' || true; } | tail -1 | cut -d/ -f2)

s1=$(stage "$feed_a" false); s2=$(stage "$feed_b" false); honest=$(ask)
s3=$(stage "$feed_a" true); s4=$(stage "$feed_b" true); both=$(ask)
s5=$(stage "$feed_b" false); one=$(ask)
s6=$(stage "$feed_a" false); back=$(ask)
cat <<JSON
{
  "network": "testnet",
  "note": "TEST ONLY. Unaudited, used by nobody, no owner. Sources are the any-app test feeds, which anybody can make lie.",
  "wasm_sha256": "$hash",
  "upload_tx": "$up",
  "feed": "$feed",
  "deploy_tx": "$deploy_tx",
  "sources": { "feed": "$feed_a", "second": "$feed_b", "asset": "$collateral" },
  "answers": {
    "honest_both_at_1": { "stage_txs": ["$s1", "$s2"], "lastprice": $honest },
    "both_lie_100_at_once": { "stage_txs": ["$s3", "$s4"], "lastprice": $both },
    "one_lies": { "stage_txs": ["$s5"], "lastprice": $one },
    "honest_again": { "stage_txs": ["$s6"], "lastprice": $back }
  }
}
JSON
