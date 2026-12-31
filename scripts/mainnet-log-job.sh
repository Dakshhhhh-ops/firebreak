#!/usr/bin/env bash
# A job of .github/workflows/evidence-mainnet-log.yml: a round of eval/real-loans/log.ts at once and then at every full hour, each put on the data branch right away.
# GitHub's timer skips many of its runs, sometimes for seven hours. So a job stays for 5.5 hours, and a run that the timer starts meanwhile waits and takes over.
# It doesn't need the right to start other jobs that way. After HOLD_UNTIL a job makes one round only, whenever the timer starts it.
set -euo pipefail
cd "$(dirname "$0")/.."
export GIT_TERMINAL_PROMPT=0
HOLD_UNTIL=2027-01-12T20:00:00Z
branch=${LOG_BRANCH:?} minutes=${LOG_MINUTES:-330} every=${LOG_EVERY_SECONDS:-3600}
remote=${LOG_REMOTE:-https://github.com/${GITHUB_REPOSITORY:-}}
# The token goes to git through the environment, so it is in no command line and no file.
if [[ $remote == https://github.com/* ]]; then
  export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=http.https://github.com/.extraheader
  GIT_CONFIG_VALUE_0="AUTHORIZATION: basic $(printf 'x-access-token:%s' "${GH_TOKEN:-}" | base64 -w0)"
  export GIT_CONFIG_VALUE_0
fi
git() { timeout 120 git "$@"; }
log_ts() { env -u GH_TOKEN -u GIT_CONFIG_VALUE_0 timeout 900 node eval/real-loans/log.ts "$@"; }
if (($(date +%s) >= $(date -d "$HOLD_UNTIL" +%s))); then minutes=0; fi

name=github-${GITHUB_RUN_ID:?}-${GITHUB_RUN_ATTEMPT:-1}
dir=$RUNNER_TEMP/mainnet-log
log=$dir/logs/$name.jsonl

# The branch as it is now. Without it a round would judge everything a second time, so no answer from GitHub ends the job.
get() {
  local found=0
  rm -rf "$dir"
  git init -q -b "$branch" "$dir" || return 1
  git ls-remote --exit-code --heads "$remote" "$branch" >/dev/null || found=$?
  if ((found == 0)); then
    git -C "$dir" fetch -q --depth 1 "$remote" "$branch" && git -C "$dir" reset -q --hard FETCH_HEAD || return 1
  elif ((found != 2)); then
    return 1 # 2: there is no such branch yet
  fi
}
for try in 1 2 3 4 5; do
  if get; then break; fi
  if ((try == 5)); then echo "::error::the branch $branch can't be read"; exit 1; fi
  sleep $((try * 10))
done
mkdir -p "$dir/logs"
cp eval/forward/live-log/.gitattributes eval/forward/live-log/vercel.json "$dir"

# Only this job writes to the branch: the workflow's concurrency group makes the next one wait. A push that fails goes out with the next round.
push() {
  local try
  git -C "$dir" add -A
  git -C "$dir" -c user.name="github-actions[bot]" -c user.email="41898282+github-actions[bot]@users.noreply.github.com" commit -q -m "Loans up to $(date -u '+%F %H:%M') UTC" || return 1
  for try in 1 2 3; do
    if git -C "$dir" push -q "$remote" "HEAD:refs/heads/$branch"; then return 0; fi
    sleep $((try * 10))
  done
  return 1
}

while :; do
  # log.ts writes down its own failures. This line is for one that didn't get that far.
  log_ts round --logs "$dir" --out "$log" --by "github-$GITHUB_RUN_ID" ||
    printf '{"type":"failed","at":"%s","by":"github-%s","why":"the round broke off"}\n' "$(date -u +%FT%TZ)" "$GITHUB_RUN_ID" >>"$log"
  log_ts count --logs "$dir" --json "$dir/summary.json" --md "$dir/README.md" --svg "$dir/badge.svg" >/dev/null || echo "::warning::the count was not updated"
  pushed=0
  push && pushed=1 || echo "::warning::the log was not pushed"
  wait=$((every - $(date +%s) % every))
  if ((SECONDS + wait > minutes * 60)); then break; fi
  sleep "$wait"
done
((pushed == 1))
