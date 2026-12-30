#!/usr/bin/env bash
# Counts the tests that `make test` runs, from the test programs themselves, and writes a shields.io badge.
# Rust: each `cargo test` of the Makefile with `-- --list`, without running them; the door's two builds count each test once. JS: `vitest list`, and the node:test files run once.
# Usage: scripts/test-count.sh <badge.json>
set -euo pipefail
out=${1:?usage: test-count.sh <badge.json>}
names() { cargo test --locked "$@" -- --list --format terse 2>/dev/null | grep ': test$'; }
list() { names "$@" | wc -l; }

# The earlier lock is the same crate without one feature: a test of both builds counts once.
door=$( { names -p firebreak-door; names -p firebreak-door --no-default-features; } | sort -u | wc -l)
others=$(list -p firebreak-core -p firebreak-guardian -p firebreak-policy -p thin-market-oracle -p firebreak-native -p firebreak-review -p firebreak-switch -p sample-vault -p sample-sale -p firebreak-feed -p firebreak-owner-delay)
bots=$(list -p firebreak-watcher -p firebreak-backfill -p firebreak-replay-lab -p firebreak-compare)
rust=$((door + others + bots))

js=0
for p in sdk census web; do
  (cd "packages/$p" && npm ci --no-audit --no-fund >/dev/null)
  n=$(cd "packages/$p" && npx vitest list --json 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).length))')
  js=$((js + n))
done
(cd packages/adapter && npm ci --no-audit --no-fund >/dev/null)
# The node:test files of the Makefile's test-js. tap prints "# tests <n>" at the end of each run.
tap() { node --test --test-reporter=tap "$@" | sed -n 's/^# tests \([0-9]*\)$/\1/p' | tail -1; }
n1=$(tap eval/real-loans/real-loans.test.ts eval/real-loans/log.test.ts eval/second-sources/second-sources.test.ts eval/attacks-elsewhere/count.test.ts eval/attacks-elsewhere/quiet.test.ts eval/settings/settings.test.ts eval/worst-price/worst-price.test.ts eval/mainnet-replay/replay.test.ts)
n2=$(cd packages/adapter && tap test/*.test.ts)
n3=$(tap eval/lenders/count.test.ts scripts/update-json.test.ts scripts/mainnet-replay-log.test.ts scripts/mainnet-dryrun.test.ts scripts/evidence.test.ts scripts/ttl.test.ts)
js=$((js + n1 + n2 + n3))

total=$((rust + js))
echo "rust $rust (door, both builds, each test once: $door; other contracts $others; bots $bots), js $js, total $total"
commas() { sed ':a;s/\B[0-9]\{3\}\>/,&/;ta' <<<"$1"; }
printf '{"schemaVersion":1,"label":"tests","message":"%s (Rust %s, JS %s)","color":"blue"}\n' \
  "$(commas "$total")" "$(commas "$rust")" "$(commas "$js")" > "$out"
