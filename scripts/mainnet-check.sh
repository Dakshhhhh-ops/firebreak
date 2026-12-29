#!/usr/bin/env bash
# The read-only check on mainnet (scripts/mainnet-xdr.sh made its transactions). Reads only, needs no key.
#   ME=G... bash scripts/mainnet-check.sh record <hash of step 01> ... <hash of step 09>   writes deployments/mainnet.json
#   bash scripts/mainnet-check.sh                                                         checks it against the network
# The check: every transaction succeeded; the code at every contract has the SHA-256 of our file in deployments/wasm,
# which CI built; the honest call answered with a price and the call after our feed lied answered with none.
set -euo pipefail
cd "$(dirname "$0")/.."
S=${STELLAR:-stellar} FILE=${FILE:-deployments/mainnet.json} RPC=${RPC:-https://mainnet.sorobanrpc.com}
# NET=testnet RPC=... PASSPHRASE=... (and mainnet-xdr.sh's test settings) checks the rehearsal on the test network.
N=(--rpc-url "$RPC" --network-passphrase "${PASSPHRASE:-Public Global Stellar Network ; September 2015}")
STEPS=(upload_engine upload_check upload_ours deploy_ours deploy_check_real deploy_check_ours honest_call ours_lie refusal_call)
tx() { curl -s "$RPC" -H 'Content-Type: application/json' -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"getTransaction\",\"params\":{\"hash\":\"$1\"}}"; }
answer() { "$S" tx fetch meta --hash "$1" "${N[@]}" --output json | node -pe "const m=JSON.parse(require('fs').readFileSync(0)); JSON.stringify((m.v4||m.v3).soroban_meta.return_value)"; }
code() { local f; f=$(mktemp); "$S" contract fetch --id "$1" "${N[@]}" -o "$f" && sha256sum "$f" | cut -d' ' -f1; rm -f "$f"; }
engine() { "$S" contract invoke "${N[@]}" --source-account "$2" --send=no --id "$1" -- setup 2>/dev/null | tail -1 | node -pe "JSON.parse(require('fs').readFileSync(0)).engine"; }
hash() { sha256sum "$1" | cut -d' ' -f1; }

if [[ ${1:-} == record ]]; then
  shift; [[ $# == 9 ]] || { echo "give the nine hashes, step 01 first"; exit 1; }
  ME=${ME:?ME=<the public address that sent them>}
  eval "$(ME=$ME RPC=$RPC bash scripts/mainnet-xdr.sh ids | awk '{gsub("-","_",$1); print $1"="$2}')"
  txs='{}' i=0
  for h in "$@"; do
    a=null; [[ ${STEPS[$i]} == *call ]] && a=$(answer "$h")
    # The answer of getTransaction carries the whole upload, too big for an argument.
    txs=$(tx "$h" | node -e "const [t,n,h,a]=process.argv.slice(1), j=JSON.parse(require('fs').readFileSync(0)).result; if (j.status!=='SUCCESS') throw new Error(n+' '+h+' is '+j.status);
      const o=JSON.parse(t); o[n]={hash:h, ledger:j.ledger, closed_at:new Date(j.createdAt*1000).toISOString(), ok:true, ...(a!=='null'&&{answer:a==='\"void\"'?null:JSON.parse(a)})}; console.log(JSON.stringify(o))" "$txs" "${STEPS[$i]}" "$h" "$a")
    i=$((i+1))
  done
  node -e "
const [txs, me, reflector, redstone, asset, ours, real, checko, e1, e2, w1, w2, w3] = process.argv.slice(1), t = JSON.parse(txs);
const at = (n) => Date.parse(t[n].closed_at) / 1000;
const honest = t.honest_call.answer, back = (s) => s && s.map ? Object.fromEntries(s.map.map((x) => [x.key.symbol, Object.values(x.val)[0]])) : null;
const h = back(honest);
const rec = {
  network: 'mainnet', passphrase: 'Public Global Stellar Network ; September 2015',
  note: 'Our price check on mainnet, read-only. It holds no money, has no owner and no lending pool reads it. Unaudited.',
  accounts: { sender: me },
  sources: {
    reflector: { id: reflector, operator: 'Reflector (reflector.network)', what: 'XLM in USDC from trades on the Stellar exchange, a round every five minutes, 14 decimals',
      age_at_honest_call_s: h ? at('honest_call') - Number(h.timestamp) : null },
    redstone: { id: redstone, operator: 'RedStone (redstone.finance)', what: 'XLM in USD, all of RedStone\\'s assets in one SEP-40 contract, 8 decimals' },
    ours: { id: ours, operator: 'us', what: 'OURS, our own test feed. Only our account can write its price. We set it to ten times Reflector\\'s price on purpose.' },
  },
  contracts: {
    check_real: { id: real, wasm_sha256: w1, engine: e1, note: 'The check, first source Reflector, second RedStone. No owner.' },
    check_ours: { id: checko, wasm_sha256: w1, engine: e2, note: 'The same check, first source Reflector, second our own feed. No owner.' },
    ours: { id: ours, wasm_sha256: w3, note: 'OUR TEST FEED, the second source of check_ours. Its admin is the sender.' },
    engine_code: { wasm_sha256: w2, note: 'Each check made its own copy of the policy engine from this code, and owns it.' },
  },
  asset: { XLM: asset },
  transactions: t,
};
require('fs').writeFileSync('$FILE', JSON.stringify(rec, null, 1) + '\n');
" "$txs" "$ME" "$reflector" "$redstone" "$asset" "$ours" "$check_real" "$check_ours" "$(engine "$check_real" "$ME")" "$(engine "$check_ours" "$ME")" \
    "$(hash deployments/wasm/mainnet/firebreak_feed.wasm)" "$(hash deployments/wasm/firebreak_policy.wasm)" "$(hash deployments/wasm/mainnet/thin_market_oracle.wasm)"
  echo "wrote $FILE"
fi

# The check.
j() { node -pe "const r=require(require('path').resolve('$FILE')); $1"; }
fail=0
for n in "${STEPS[@]}"; do
  s=$(tx "$(j "r.transactions.$n.hash")" | node -pe "JSON.parse(require('fs').readFileSync(0)).result.status")
  printf '%-18s %s\n' "$n" "$s"; [[ $s == SUCCESS ]] || fail=1
done
for c in check_real check_ours ours; do
  got=$(code "$(j "r.contracts.$c.id")") want=$(j "r.contracts.$c.wasm_sha256")
  file=deployments/wasm/mainnet/$([[ $c == ours ]] && echo thin_market_oracle || echo firebreak_feed).wasm
  [[ $got == "$want" && $(hash "$file") == "$want" ]] && echo "$c: code on mainnet = $file ($want)" || { echo "$c: MISMATCH, mainnet has $got"; fail=1; }
done
for c in check_real check_ours; do
  got=$(code "$(j "r.contracts.$c.engine")")
  [[ $got == "$(hash deployments/wasm/firebreak_policy.wasm)" ]] && echo "$c's engine: code on mainnet = deployments/wasm/firebreak_policy.wasm" || { echo "$c's engine: MISMATCH $got"; fail=1; }
done
[[ $(j "!!r.transactions.honest_call.answer") == true ]] && echo "honest call: answered with a price" || { echo "honest call: no price"; fail=1; }
[[ $(j "!r.transactions.refusal_call.answer") == true ]] && echo "refusal call: answered with no price" || { echo "refusal call: gave a price"; fail=1; }
[[ $fail == 0 ]] && echo "mainnet: all match" || { echo "mainnet: something differs"; exit 1; }
