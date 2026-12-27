#!/usr/bin/env bash
# A job of .github/workflows/attack-log.yml. GitHub stops a job after 6 hours, so each one starts the next when it is done.
# Two at a time would set each other's prices. The workflow's concurrency group makes the next one wait.
#   attack-job.sh needed          is the log still on, and does no other run take care of it?
#   attack-job.sh run             attacks for 5.5 hours and puts its log and the count on the branch attack-log every 10 minutes
#   attack-job.sh publish <log>   puts them there once
set -euo pipefail
cd "$(dirname "$0")/.."
export GIT_TERMINAL_PROMPT=0
minutes=${ATTACK_MINUTES:-25} every=${ATTACK_PUBLISH_SECONDS:-600} # 25 instead of 330 until version 2 of the door is on main, so that its pools take over soon
remote=${ATTACK_REMOTE:-https://github.com/${GITHUB_REPOSITORY:-}}
# The token goes to git through the environment, so it is in no command line and no file.
if [[ $remote == https://github.com/* ]]; then
  export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=http.https://github.com/.extraheader
  GIT_CONFIG_VALUE_0="AUTHORIZATION: basic $(printf 'x-access-token:%s' "${GH_TOKEN:-}" | base64 -w0)"
  export GIT_CONFIG_VALUE_0
fi
# Without a limit, one connection that hangs would hold up every later push and the start of the next job.
git() { timeout 120 git "$@"; }
gh() { timeout 60 gh "$@"; }
is_over() { (($(date +%s) >= $(date -d "$(sed -n "s/^export const ENDS_AT = '\(.*\)';$/\1/p" scripts/attack-log.ts)" +%s))); }

needed() {
  local others
  if is_over; then echo no; return; fi
  if [[ $GITHUB_EVENT_NAME != schedule ]]; then echo yes; return; fi
  # If GitHub doesn't answer: one run too many only waits its turn.
  others=$(gh api "repos/$GITHUB_REPOSITORY/actions/workflows/attack-log.yml/runs?per_page=50" \
    --jq "[.workflow_runs[] | select(.id != $GITHUB_RUN_ID and .status != \"completed\")] | length") || others=0
  if [[ $others == 0 ]]; then echo yes; else echo no; fi
}

# Starts from the branch as it is now, adds this job's file, counts all files again and pushes.
put() {
  local log=$1 dir=$2 found=0
  git init -q -b attack-log "$dir" || return 1
  git ls-remote --exit-code --heads "$remote" attack-log >/dev/null || found=$?
  if ((found == 0)); then
    git -C "$dir" fetch -q --depth 1 "$remote" attack-log && git -C "$dir" reset -q --hard FETCH_HEAD || return 1
  elif ((found != 2)); then
    return 1 # 2: there is no such branch yet. Anything else: no answer
  fi
  mkdir -p "$dir/logs" && cp eval/forward/live-log/.gitattributes eval/forward/live-log/vercel.json "$dir" || return 1
  # Whole lines only: the next one may be half written.
  head -n "$(wc -l <"$log")" "$log" >"$dir/logs/$(basename "$log")" || return 1
  env -u GH_TOKEN -u GIT_CONFIG_VALUE_0 node scripts/attack-log.ts count --logs "$dir/logs" --json "$dir/summary.json" --md "$dir/README.md" --svg "$dir/badge.svg" >/dev/null || echo "::warning::the count was not updated" >&2
  git -C "$dir" add -A || return 1
  if git -C "$dir" diff --cached --quiet; then return 0; fi
  git -C "$dir" -c user.name="${ATTACK_AUTHOR:-github-actions[bot]}" -c user.email="${ATTACK_EMAIL:-41898282+github-actions[bot]@users.noreply.github.com}" \
    commit -q -m "Rounds up to $(date -u '+%F %H:%M') UTC" || return 1
  git -C "$dir" push -q "$remote" HEAD:refs/heads/attack-log
}

publish() {
  local try dir
  for try in 1 2 3 4; do
    dir=$(mktemp -d)
    if put "$1" "$dir"; then rm -rf "$dir"; return 0; fi
    rm -rf "$dir"
    echo "push $try did not go through, starting again from the branch as it is now" >&2
    sleep $((try * 5))
  done
  return 1
}

# One call that fails must not end the log. GitHub's timer has not started a single run in this repository so far.
start() {
  local wait
  for wait in 0 30 60 120 240; do
    sleep "$wait"
    if gh workflow run "$1" -R "$GITHUB_REPOSITORY" --ref "${GITHUB_REF_NAME:-main}"; then return 0; fi
  done
  return 1
}

run() {
  local log=$RUNNER_TEMP/github-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT.jsonl pause=60 waited attacker failed=0
  : >"$log"
  env -u GH_TOKEN -u GIT_CONFIG_VALUE_0 node scripts/attack-log.ts run --out "$log" --by "github-$GITHUB_RUN_ID" --minutes "$minutes" &
  attacker=$!
  while kill -0 "$attacker" 2>/dev/null; do
    # The first push comes early, so a job that can't push is seen at once.
    for ((waited = 0; waited < (pause < every ? pause : every); waited += 5)); do
      kill -0 "$attacker" 2>/dev/null || break
      sleep 5
    done
    pause=$every
    publish "$log" || echo "::warning::the log was not pushed, trying again in $every s"
  done
  publish "$log" || failed=1
  wait "$attacker" || failed=1
  # After a failure the workflow's job `again` starts the next one, after a pause, so that a job that can't work doesn't start itself over and over.
  if ((failed == 0)) && ! is_over; then
    start attack-log.yml || failed=1
    # The timer of test-pools.yml doesn't work either, so every job of ours starts it.
    start test-pools.yml || echo "::warning::could not start test-pools"
  fi
  return "$failed"
}

case ${1:-} in
  needed) needed ;;
  run) run ;;
  publish) publish "$2" ;;
  *) echo "usage: attack-job.sh needed | run | publish <log>" >&2; exit 2 ;;
esac
