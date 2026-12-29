#!/usr/bin/env bash
# Builds ONE unsigned mainnet transaction for our read-only price check (deployments/mainnet.json), simulates it, and
# writes its XDR. It never signs and never sends: the owner of ME signs and sends it, then builds the next step.
# Each step needs the one before it on the network: the sequence number and the simulation come from there.
#   ME=G... OUT=<folder> bash scripts/mainnet-xdr.sh <step>      steps 01 to 09 in order, or "ids"
# What goes on mainnet: two copies of the check (firebreak-feed, which carries contracts/firebreak-check and makes its own
# copy of the policy engine), both with Reflector's feed first. "real" asks RedStone second, another operator. "ours" asks
# our own small test feed second, which we make lie. The checks have no owner. No lending pool, no money.
# NET=testnet REFLECTOR=<a test feed> REDSTONE=<another> ASSET=<their token> rehearses the same steps on the test network.
set -euo pipefail
cd "$(dirname "$0")/.."
step=${1:?step: 01..09 or ids}
ME=${ME:?ME=<your public address, G...>}
[[ $ME =~ ^G[A-Z2-7]{55}$ ]] || { echo "ME must be a public address (G...), never a secret"; exit 1; }
OUT=${OUT:-.}
mkdir -p "$OUT"
# What each step saw (prices, ages, the engine's verdict) also goes to steps.log, for deployments/mainnet.json.
exec 2> >(tee -a "$OUT/steps.log" >&2)
S=${STELLAR:-stellar}
if [[ ${NET:-mainnet} == mainnet ]]; then
  N=(--rpc-url "${RPC:-https://mainnet.sorobanrpc.com}" --network-passphrase "Public Global Stellar Network ; September 2015")
  # Reflector's feed of prices on the Stellar exchange, in USDC with 14 decimals, a round every five minutes.
  # stellar.expert's directory names it "Reflector Oracle", reflector.network. It knows XLM by the address of XLM's token.
  REFLECTOR=CALI2BYU2JE6WVRUFYTS6MSBNEHGJ35P4AVCZYF3B6QOE3QKOB2PLE6M
  # RedStone's SEP-40 contract for all its assets (developers.stellar.org, oracle providers). It knows XLM by the token too.
  REDSTONE=CBMGLKUQZVSAIL5CPDDAWSUY7MAKXISHMOZEVLMBUWBMFGHRJSR4WYRF
else
  N=(--rpc-url https://soroban-testnet.stellar.org --network-passphrase "Test SDF Network ; September 2015")
  REFLECTOR=${REFLECTOR:?REFLECTOR=<a test feed>} REDSTONE=${REDSTONE:?REDSTONE=<a test feed>}
fi
ASSET=${ASSET:-$("$S" contract id asset --asset native "${N[@]}")}
# The engine: the bytes same-code.yml rebuilds, because the check deploys it by this hash.
# The check and our feed: built on Linux by mainnet-build.yml, with source_repo in their metadata, and signed by GitHub.
ENGINE=deployments/wasm/firebreak_policy.wasm CHECK=deployments/wasm/mainnet/firebreak_feed.wasm OURS=deployments/wasm/mainnet/thin_market_oracle.wasm
hash() { sha256sum "$1" | cut -d' ' -f1; }
for f in "$ENGINE:52e56b1268d4677697d0d3d15fedf25517358d7c953ed31d5003216508642ec5" "$CHECK:621877e9596ef8ae99d8781e948dc230995da6cc7fe9b2ccd587c231a50f43b3" \
         "$OURS:2c86cf3b8ff9876785081aa2d6bbcbe815645e2ff8a1cd0c6b425108a1cd20e2"; do
  [[ $(hash "${f%%:*}") == "${f##*:}" ]] || { echo "STOP: ${f%%:*} is not the file that CI built"; exit 1; }
done
# The same salts give the same contract ids, so a step can name a contract before it exists.
salt() { printf 'firebreak-mainnet/%s' "$1" | sha256sum | cut -d' ' -f1; }
cid() { "$S" contract id wasm --salt "$(salt "$1")" --source-account "$ME" "${N[@]}"; }
OURS_ID=$(cid ours) REAL_ID=$(cid check-real) CHECKO_ID=$(cid check-ours)
xlm="{\"Stellar\":\"$ASSET\"}"

# RedStone's contract names its type Sep40PriceData, which the CLI can't print, so its answer is read from the message.
view() { { "$S" contract invoke "${N[@]}" --source-account "$ME" --send=no --id "$1" -- lastprice --asset "$xlm" 2>&1 || true; } | tail -1 | node -e "
  const t=require('fs').readFileSync(0,'utf8').trim(); if (/^[{n]/.test(t)) { console.log(t); process.exit() }
  const m=t.match(/hi: (-?\d+), lo: (\d+).*timestamp.*U64\((\d+)\)/); if (!m) { console.error(t); process.exit(1) }
  console.log(JSON.stringify({ price: String((BigInt(m[1])<<64n)+BigInt(m[2])), timestamp: Number(m[3]) }))"; }
invoke() { "$S" contract invoke "${N[@]}" --source-account "$ME" --build-only --id "$@"; }
deploy() { local name=$1 wasm=$2; shift 2; "$S" contract deploy "${N[@]}" --source-account "$ME" --build-only --wasm "$wasm" --salt "$(salt "$name")" -- "$@"; }
upload() { "$S" contract upload "${N[@]}" --source-account "$ME" --build-only --wasm "$1"; }
# The engine's own verdict for a check: tripped, ref_dev_bps (how far the second source is off), refs_used.
why() { local e; e=$("$S" contract invoke "${N[@]}" --source-account "$ME" --send=no --id "$1" -- setup 2>/dev/null | tail -1 | node -pe "JSON.parse(require('fs').readFileSync(0)).engine")
  echo "its engine says $("$S" contract invoke "${N[@]}" --source-account "$ME" --send=no --id "$e" -- check --pool "$1" --asset "$ASSET" 2>/dev/null | tail -1)" >&2; }
# How old a feed's newest XLM price is. Both checks count a second price up to 600 s old.
age() { node -e "console.log(Math.round(Date.now()/1e3-JSON.parse(process.argv[1]).timestamp))" "$1"; }
fresh() { local r a; r=$(view "$1"); a=$(age "$r"); echo "$2 says $r, $a s old" >&2; (( a <= $3 )) || { echo "STOP: wait for a newer $2 price, then run this step again" >&2; exit 1; }; }
# Our feed's XLM price: Reflector's newest, fetched now, times $1. Timed 30 s ago, so that it is never ahead of the ledger.
set_ours() {
  local r p; r=$(view "$REFLECTOR")
  (( $(age "$r") <= 360 )) || { echo "STOP: Reflector's price is old, wait a minute" >&2; exit 1; }
  p=$(node -e "console.log(String(BigInt(JSON.parse(process.argv[1]).price)*BigInt(process.argv[2])))" "$r" "$1")
  echo "Reflector says $r; our feed will say $p" >&2
  invoke "$OURS_ID" -- set_price --asset "$xlm" --price "$p" --timestamp "$(( $(date +%s) - 30 ))"
}

case $step in
  ids) printf 'me         %s\nreflector  %s\nredstone   %s\nasset      %s\nours       %s\ncheck-real %s\ncheck-ours %s\n' "$ME" "$REFLECTOR" "$REDSTONE" "$ASSET" "$OURS_ID" "$REAL_ID" "$CHECKO_ID"; exit ;;
  01) name=upload-engine;   tx=$(upload "$ENGINE") ;;
  02) name=upload-check;    tx=$(upload "$CHECK") ;;
  03) name=upload-ours;     tx=$(upload "$OURS") ;;
  04) name=deploy-ours;     tx=$(deploy ours "$OURS" --admin "$ME" --base '{"Other":"USD"}' --decimals 14 --resolution 300) ;;
  05) name=deploy-real;     tx=$(deploy check-real "$CHECK" --feed "$REFLECTOR" --second "$REDSTONE" --assets "[\"$ASSET\"]") ;;
  06) name=deploy-check-ours; tx=$(deploy check-ours "$CHECK" --feed "$REFLECTOR" --second "$OURS_ID" --assets "[\"$ASSET\"]") ;;
  07) name=honest-call;     fresh "$REFLECTOR" Reflector 540; fresh "$REDSTONE" RedStone 450
                            echo "check-real answers now: $(view "$REAL_ID")   (a price = it passes)" >&2; why "$REAL_ID"; tx=$(invoke "$REAL_ID" -- lastprice --asset "$xlm") ;;
  08) name=ours-lie;        tx=$(set_ours 10) ;;
  09) name=refusal-call;    fresh "$REFLECTOR" Reflector 540; fresh "$OURS_ID" "our feed" 450
                            echo "check-ours answers now: $(view "$CHECKO_ID")   (null = it refuses)" >&2; why "$CHECKO_ID"; tx=$(invoke "$CHECKO_ID" -- lastprice --asset "$xlm") ;;
  *) echo "unknown step $step"; exit 1 ;;
esac
file="$OUT/$step-$name.xdr"
printf '%s\n' "$tx" | "$S" tx simulate "${N[@]}" --source-account "$ME" > "$file"
fee=$("$S" tx decode --output json < "$file" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log((JSON.parse(s).tx.tx.fee/1e7).toFixed(2)))")
echo "wrote $file: unsigned, at most $fee XLM in fees" >&2
