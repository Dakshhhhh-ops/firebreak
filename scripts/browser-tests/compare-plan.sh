#!/usr/bin/env bash
# Many parts of compare.sh, four at a time, each with its own seed. Fails if one of them does.
#   bash scripts/browser-tests/compare-plan.sh <first seed> <<< "<kind> <parts> <cases in a part>"   one kind a line
set -uo pipefail
bad=$(mktemp -u)
part() { bash "$(dirname "$0")/compare.sh" "$2" "$3" 0 "$4" || touch "$1"; }
export -f part
while read -r kind parts cases; do
  for i in $(seq "$parts"); do echo "$bad $kind $(($1 + i - 1)) $cases"; done
done | xargs -P 4 -L 1 bash -c 'part "$@"' "$0"
[ ! -e "$bad" ]
