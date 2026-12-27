#!/usr/bin/env bash
# Counts the long run of simulated users again from its saved lines: docs/MODEL.md
#   bash scripts/count-model-run.sh <file>...
# Fails if a part found a difference, if one of the answers at the door never came up, or with less than
# LEAST calls (default 0).
set -euo pipefail
cat "$@" | awk -v least="${LEAST:-0}" '
  /^seed [0-9]+: .* no difference$/ { parts++; calls += $5 }
  /^seed [0-9]+, users at the door:/ {
    accepted += $7
    line = $0; gsub(/[^0-9 ]/, " ", line); n = split(line, x, " ")
    # x: seed, accepted, six reasons, not installed, over the ceiling, fill not alone
    if (n != 11) { print "cannot read: " $0; bad = 1 }
    for (i = 3; i <= 11; i++) sum[i] += x[i]
  }
  /cases: Test failed|^FAILED/ { print; bad = 1 }
  END {
    split("no rule|abnormal|cannot judge|no second source|pool price differs|engine failed|not installed|over the ceiling|fill not alone", name, "|")
    print calls + 0 " calls compared, in " parts + 0 " parts that ended without a difference"
    print "at the door, by simulated users: " accepted + 0 " accepted"
    if (!accepted) bad = 1
    for (i = 3; i <= 11; i++) { print "  " (i < 9 ? "refused, " : "failed, ") name[i - 2] ": " sum[i] + 0; if (!sum[i]) bad = 1 }
    if (calls < least) { print "less than " least " calls"; bad = 1 }
    exit bad
  }'
