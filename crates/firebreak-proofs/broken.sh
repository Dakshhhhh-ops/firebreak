#!/usr/bin/env bash
# Puts one mistake at a time into the contracts and checks that the proof fails. The files are put
# back afterwards. Needs the same tools as prove.sh.
set -euo pipefail
cd "$(dirname "$0")/../.."
unset GITHUB_STEP_SUMMARY
core=contracts/firebreak-core/src door=contracts/firebreak-door/src
missed=0

try() { # file, the right code, the mistake, the proof
  cp "$1" "$1.right"
  trap 'mv "$1.right" "$1"; touch "$1"; trap - RETURN' RETURN # touch: else it isn't built again
  WANT=$2 BAD=$3 perl -0pi -e '$n = s/\Q$ENV{WANT}\E/$ENV{BAD}/; END { exit !$n }' "$1"
  if ! bash crates/firebreak-proofs/prove.sh "$4" > broken.log 2>&1 &&
    why=$(grep -hm1 "^Failed Checks: assertion failed" target/proofs/result_output_dir/*); then
    echo "noticed: \`$3\` instead of \`$2\`, by $4 ($why)"
  else
    echo "NOT NOTICED: \`$3\` instead of \`$2\`, by $4"
    tail -20 broken.log
    missed=1
  fi
  rm broken.log
}

try $core/decide.rs 'v.dev_bps > cfg.max_dev_bps' 'v.dev_bps >= cfg.max_dev_bps' rounds_3::stops_exactly
try $core/decide.rs 'r.ts < last_ts' 'r.ts <= last_ts' rounds_3::a_price_is_judged
try $core/decide.rs 'd <= rec.band_bps' 'd < rec.band_bps' rounds_3::a_stop_ends
try $core/math.rs 'Some(a + (b - a) / 2)' 'Some(b)' a_minority_cannot
try $core/lib.rs '0 | 1 | 3)' '0 | 1 | 3 | 4)' a_stop_is_never_loosened
try $door/lib.rs 'x / c + (x % c != 0) as i128' 'x / c' rounding_up_is_exact
try $door/lib.rs '1 => (now, 0),' '1 => (0, 0),' two_clock_hours
try $door/lib.rs 'parts.max()' 'parts.min()' whatever_leaves
exit $missed
