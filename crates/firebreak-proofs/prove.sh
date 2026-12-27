#!/usr/bin/env bash
# Runs the proofs whose names contain one of the given words, or all of them.
# Needs Linux, Kani 0.69.0, cvc5 1.5.0 and Bitwuzla 0.11.1, see docs/PROOFS.md.
set -euo pipefail
cd "$(dirname "$0")"
out=../../target/proofs

# Kani starts its solvers by name. These two stand in front of the real ones.
bin=$(mktemp -d)
cat > "$bin/cvc5" <<END
#!/bin/bash
# In whole numbers instead of bits, multiplications and divisions are easy.
exec "$(command -v cvc5)" --solve-bv-as-int=sum "\$@"
END
cat > "$bin/bitwuzla" <<END
#!/bin/bash
# Kani's translator (CBMC 6.11) swaps the result of a multiplication with its overflow flag when it
# writes for this solver. Then true statements fail. This swaps them back.
sed -i -E 's/\(concat (\(\(_ extract [0-9]+ 0\) (prod|\?sum)\)) (\(ite [^#]* #b1 #b0\))\)/(concat \3 \1)/g' "\${@: -1}"
exec "$(command -v bitwuzla)" ${BITWUZLA_FLAGS:-} "\$@"
END
chmod +x "$bin"/*
PATH=$bin:$PATH

kani=(cargo kani "${@/#/--harness=}" --target-dir "$out" -Z stubbing -Z unstable-options
  --no-memory-safety-checks --no-assertion-reach-checks ${KANI_FLAGS:-})
"${kani[@]}" --only-codegen

# Kani can't see that the loops over the second sources end after four turns. If a limit here were
# too small, the proof would fail.
loops=$(grep -rahoE '_RINvYI\w*5slice4iter4Iter\w*8try_fold\w*6usable\w*|_RNv\w*14firebreak_core6decide6decide\b' "$out/kani" |
  sort -u | sed -E 's/6decide6decide$/&.1:5/; t; s/$/.0:5/' | paste -sd,) || true

rm -rf "$out/result_output_dir"
failed=0
"${kani[@]}" -j 4 --output-format terse --output-into-files ${loops:+--cbmc-args --unwindset "$loops"} || failed=1

# One line for each statement. A statement about the rule has one proof for every number of rounds.
# An interesting case (`kani::cover!`) that no proof reaches would mean that a proof is empty.
awk '
  FNR == 1 { name = FILENAME; sub(/.*\//, "", name); sub(/rounds_[0-9]+::/, "", name); runs[name]++ }
  /^Check / { cover = /\.cover\./ }
  /- Status:/ { reached = $3 == "SATISFIED" }
  /- Location:/ && cover { met[name " " $3] += reached }
  /^VERIFICATION:- SUCCESSFUL/ { proven[name]++ }
  /^Verification Time:/ { seconds[name] += $3 }
  END {
    print "| Proof | Runs | Result | Seconds |"
    print "|---|---|---|---|"
    for (name in runs) {
      ok = proven[name] == runs[name]
      printf "| %s | %d | %s | %d |\n", name, runs[name], ok ? "proven" : "**failed**", seconds[name]
      bad += !ok
    }
    for (place in met) if (!met[place]) { print "\nNever reached: " place; bad++ }
    exit(bad > 0)
  }' "$out"/result_output_dir/* | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"
exit $failed
