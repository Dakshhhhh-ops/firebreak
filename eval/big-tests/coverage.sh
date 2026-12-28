#!/usr/bin/env bash
# Test 7: the share of the contracts' lines that their ordinary tests run. Needs cargo-llvm-cov.
#   bash eval/big-tests/coverage.sh <empty folder>    the folder takes the repo at the commit with the worst-price rule
set -euo pipefail
cd "$(dirname "$0")/../.."
contracts=(-p firebreak-core -p firebreak-guardian -p firebreak-policy -p firebreak-door -p firebreak-switch)
# Only the contracts themselves: not their tests, not the stand-ins, not other crates.
measure() { cargo llvm-cov --locked --summary-only --ignore-filename-regex '(/test\.rs|/test/|/fixtures/|/crates/|/experiments/|/registry/|/rustc/)' "$@" | grep -E '^(Filename|[a-z].*\.rs|TOTAL)'; }
echo "The contracts at $(git rev-parse --short HEAD)"
measure "${contracts[@]}"
git worktree add --quiet --detach "$1" 5055ffdc30c01d3b8b185a365f22a86a9ddceda1
cd "$1"
echo "The lock with the worst-price rule, at $(git rev-parse --short HEAD)"
measure -p firebreak-door --features worst-price
