#!/usr/bin/env bash
# Can the comparison see a difference? Three cases that are wrong on purpose have to be reported. And the first runs did report
# differences: each of their three causes is put back here, has to bring the difference back, and without it the same case agrees.
#   bash scripts/browser-tests/compare-broken.sh          needs what compare.sh needs
set -uo pipefail
cd "$(dirname "$0")/../.."
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
bin="${CARGO_TARGET_DIR:-scripts/browser-tests/host/target}/release/firebreak-browser-compare" lock=packages/web/public/contracts/lock.wasm bad=0
# expect <same|different> <what> <lines> [lock file]
expect() {
  local out; out=$("$bin" "${4:-$lock}" deployments/wasm/firebreak_policy.wasm vendor/blend-v2/pool.wasm < "$3")
  node -e 'const [want, what, out] = process.argv.slice(1), r = JSON.parse(out), was = r.different ? "different" : "same";
    console.log(JSON.stringify({ what, want, was, right: want === was, example: r.differences[0] })); process.exit(want === was ? 0 : 1)' "$1" "$2" "$out" || bad=1
}
cases() { node scripts/browser-tests/cases.ts "$@"; }

cases checks 1 20 21 > "$tmp/ceiling"
expect same "a loan above the ceiling" "$tmp/ceiling"
# Everybody gets one unit more than on the other side.
node -e 'process.stdout.write(require("fs").readFileSync(process.argv[1], "utf8").replace(/(\["mint","[^"]*","[^"]*",")(\d+)/g, (_, a, n) => a + (BigInt(n) + 1n)))' "$tmp/ceiling" > "$tmp/unit"
expect different "broken on purpose: one unit too much on one side" "$tmp/unit"
sed 's/"error 2"/"error 8"/' "$tmp/ceiling" > "$tmp/number"
expect different "broken on purpose: the wrong error number" "$tmp/number"
gzip -dc packages/web/public/planted/D15.gz > "$tmp/D15.wasm"
expect different "broken on purpose: the lock with planted mistake D15 on one side" "$tmp/ceiling" "$tmp/D15.wasm"

# cause <name in PUT_BACK> <what it was> <attacks|checks> <seed> <from> <to>
cause() {
  cases "${@:3}" > "$tmp/case"
  expect same "$2: mended, $3 $4 from $5" "$tmp/case"
  export PUT_BACK=$1
  cases "${@:3}" > "$tmp/case"
  expect different "$2: put back, $3 $4 from $5" "$tmp/case"
  unset PUT_BACK
}
cause clock "after a step back one side kept old prices and an old time" attacks 2026122801 0 50
cause numbers "a copied host drew a signature's number a second time" checks 2026122802 13 14
cause silence "a silent source failed without a number on one side" attacks 2026122804 215 216
exit $bad
