#!/usr/bin/env bash
# Test 5: lets cargo-mutants put its own mistakes into one contract and runs the contracts' ordinary tests after each.
#   OUT=<folder> bash eval/big-tests/mistakes.sh <core|engine|guardian|lock|worst-price> <share, like 1/4>, or: list
# Writes one line for each mistake to $OUT/mistakes.jsonl. It works on a copy, the contracts here stay as they are.
set -euo pipefail
cd "$(dirname "$0")/../.."
what=$1 share=${2:-0/1} commit=5055ffdc30c01d3b8b185a365f22a86a9ddceda1
mkdir -p "$OUT"
tests=firebreak-core,firebreak-guardian,firebreak-policy,firebreak-door
common=(--no-shuffle --colors never --test-package "$tests" --cargo-arg=--locked)
case $what in
core) args=(-p firebreak-core) ;;
engine) args=(-p firebreak-policy) ;;
guardian) args=(-p firebreak-guardian) ;;
lock) args=(-p firebreak-door) ;;
worst-price)
  git worktree add --detach "$OUT/lock" "$commit"
  git diff HEAD "$commit" -- contracts/firebreak-door/src/lib.rs > "$OUT/new-lines.diff"
  cd "$OUT/lock"
  args=(-p firebreak-door --features firebreak-door/worst-price --in-diff "$OUT/new-lines.diff") ;;
list)
  for p in core policy guardian door; do echo "firebreak-$p: $(cargo mutants --list -p "firebreak-$p" | wc -l)"; done
  : > "$OUT/mistakes.jsonl"
  exit ;;
esac
code=0
# Share 1/4 is the first of four; the tool counts from 0.
cargo mutants "${args[@]}" "${common[@]}" --shard "$((${share%/*} - 1))/${share#*/}" -o "$OUT" || code=$?
jq -c --arg what "$what" --arg share "$share" --arg commit "$(git rev-parse HEAD)" '
  (.outcomes[] | select(.scenario != "Baseline") | {what: $what, share: $share, mistake: .scenario.Mutant.name, result: .summary}),
  {what: $what, share: $share, commit: $commit, end: true, mistakes: .total_mutants, caught, missed, timeout, unviable}' "$OUT/mutants.out/outcomes.json" > "$OUT/mistakes.jsonl"
tail -n 1 "$OUT/mistakes.jsonl"
[ "$code" = 0 ] || [ "$code" = 2 ] || [ "$code" = 3 ]
