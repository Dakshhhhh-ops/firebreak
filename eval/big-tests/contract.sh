#!/usr/bin/env bash
# Test 4: asks the contract about random cases and compares with the copy of the arithmetic.
#   bash eval/big-tests/contract.sh prepare <empty folder>                        the repo at the commit with the worst-price rule
#   bash eval/big-tests/contract.sh build <that folder>
#   bash eval/big-tests/contract.sh ask <that folder> <seed> <cases> <real|edge|short>   prints one JSON line for each kind of loan and lock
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
  "$here/../../target/release/big_tests" draw "$3" "$4" "$5" > "$cases"
  started=$(date +%s)
  # A failure shows only what the test itself prints.
  if out=$(cd "$2" && BIG_CASES=$cases BIG_KIND=$5 cargo test --locked -q -p firebreak-door --features worst-price the_contract_answers_like_the_copy -- --nocapture 2>&1); then ok=true; else ok=false; fi
  { grep '^BIG ' <<< "$out" || true; } | sed "s/^BIG {/{\"seed\":\"$3\",\"seconds\":$(($(date +%s) - started)),\"complete\":$ok,/"
  $ok || { grep -v '^BIG ' <<< "$out" | tail -c 3000 >&2; exit 1; }
  ;;
*) sed -n 2,5p "$0"; exit 1 ;;
esac
