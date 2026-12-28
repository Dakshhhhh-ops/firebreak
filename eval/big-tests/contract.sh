#!/usr/bin/env bash
# Test 4: asks the contract about random cases and compares with the copy of the arithmetic.
#   bash eval/big-tests/contract.sh prepare <empty folder>                        the repo at the commit with the worst-price rule
#   bash eval/big-tests/contract.sh build <that folder>
#   bash eval/big-tests/contract.sh ask <that folder> <seed> <cases> <real|edge|short> <least earlier prices>   prints one JSON line for each kind of loan and lock
#   bash eval/big-tests/contract.sh teeth <that folder>                          whether it notices two mistakes put into the contract
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
commit=5055ffdc30c01d3b8b185a365f22a86a9ddceda1
case $1 in
prepare)
  git -C "$here" worktree add --detach "$2" "$commit"
  cp "$here/on-the-contract.rs" "$2/contracts/firebreak-door/src/test/big.rs"
  printf '%s\n' '#[cfg(feature = "worst-price")]' 'mod big;' > "$2/mod"
  # Beside the other tests: after the line that names the last of them.
  sed -i "/^mod worst;$/r $2/mod" "$2/contracts/firebreak-door/src/test/mod.rs"
  git -C "$2" diff --quiet -- contracts/firebreak-door/src/lib.rs contracts/firebreak-core contracts/firebreak-policy deployments
  sha256sum "$2/contracts/firebreak-door/src/lib.rs" "$2/deployments/wasm/firebreak_door.wasm"
  rm "$2/mod"
  ;;
build)
  (cd "$2" && cargo test --locked -p firebreak-door --features worst-price --no-run)
  cargo build --locked --release -p firebreak-backfill --bin big_tests
  ;;
ask)
  cases=$(mktemp)
  trap 'rm -f "$cases"' EXIT
  "$here/../../target/release/big_tests" draw "$3" "$4" "$5" "$6" > "$cases"
  started=$(date +%s)
  # A failure shows only what the test itself prints.
  if out=$(cd "$2" && BIG_CASES=$cases BIG_KIND=$5 BIG_HISTORY=$6 cargo test --locked -q -p firebreak-door --features worst-price the_contract_answers_like_the_copy -- --nocapture 2>&1); then ok=true; else ok=false; fi
  { grep '^BIG ' <<< "$out" || true; } | sed "s/^BIG {/{\"seed\":\"$3\",\"seconds\":$(($(date +%s) - started)),\"complete\":$ok,/"
  $ok || { grep -v '^BIG ' <<< "$out" | tail -c 3000 >&2; exit 1; }
  ;;
teeth)
  # The window one round shorter, and a factor of the debt left out: the comparison has to see both, in made-up and in real cases.
  lock=$2/contracts/firebreak-door/src/lib.rs
  cp "$lock" "$2/right"
  for mistake in 's/&(policy.records + 1)/\&policy.records/' 's/let price = if net > 0 { low } else { high };/let price = low;/'; do
    sed -i "$mistake" "$lock"
    ! cmp -s "$lock" "$2/right"
    for kind in edge real; do
      if bash "$0" ask "$2" 1 500 "$kind" 18 > "$2/out" 2> "$2/err" || ! grep -q ' differ: ' "$2/err"; then echo "NOT noticed in $kind cases: $mistake"; exit 1; fi
      echo "noticed in $kind cases, $(jq -s 'map(.wrong) | add' "$2/out") of $(jq -s 'map(.cases) | add' "$2/out") answered otherwise: $mistake"
    done
    cp "$2/right" "$lock"
  done
  ;;
*) sed -n 2,6p "$0"; exit 1 ;;
esac
