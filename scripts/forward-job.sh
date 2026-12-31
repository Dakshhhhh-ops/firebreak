#!/usr/bin/env bash
# A recorder job of .github/workflows/evidence-forward-test.yml. GitHub stops a job after 6 hours, so each one starts the next halfway and two overlap.
# GitHub's timer is only the second way to start one, because it skips runs when GitHub is busy.
#   forward-job.sh needed          is the test still on, and is the newest recorder older than half a job?
#   forward-job.sh record          records for 5.5 hours and puts its log on the branch live-log (or $FORWARD_BRANCH) every 10 minutes
#   forward-job.sh publish <log>   puts it there once
set -euo pipefail
cd "$(dirname "$0")/.."
export GIT_TERMINAL_PROMPT=0
minutes=${FORWARD_MINUTES:-330} half=${FORWARD_HALF_SECONDS:-9600} every=${FORWARD_PUBLISH_SECONDS:-600}
remote=${FORWARD_REMOTE:-https://github.com/${GITHUB_REPOSITORY:-}}
# The token goes to git through the environment, so it is in no command line and no file.
if [[ $remote == https://github.com/* ]]; then
  export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=http.https://github.com/.extraheader
  GIT_CONFIG_VALUE_0="AUTHORIZATION: basic $(printf 'x-access-token:%s' "${GH_TOKEN:-}" | base64 -w0)"
  export GIT_CONFIG_VALUE_0
fi
# Without a limit, one connection that hangs would hold up every later push and the start of the next job.
git() { timeout 120 git "$@"; }
gh() { timeout 60 gh "$@"; }
# Which test: eval/forward with evidence-forward-test.yml and live-log, or eval/forward-2 with evidence-forward-2.yml and live-log-2.
dir_=${FORWARD_DIR:-eval/forward} branch=${FORWARD_BRANCH:-live-log} workflow=${FORWARD_WORKFLOW:-evidence-forward-test.yml}
export FORWARD_DIR=$dir_ FORWARD_BRANCH=$branch
# A test without an end (end_utc null) has a year left, always.
seconds_left() { node -p 'const e = JSON.parse(fs.readFileSync(process.env.FORWARD_DIR + "/rule.json")).end_utc; e === null ? 31536000 : Math.floor(Date.parse(e) / 1000 - Date.now() / 1000)'; }

# How many other jobs are waiting or running that started in the last $1 seconds.
younger() {
  gh api "repos/$GITHUB_REPOSITORY/actions/workflows/$workflow/runs?per_page=50" \
    --jq "[.workflow_runs[] | select(.id != $GITHUB_RUN_ID and .status != \"completed\" and now - (.run_started_at | fromdate) < $1)] | length"
}

needed() {
  local others
  if (($(seconds_left) <= 0)); then echo no; return; fi
  if [[ $GITHUB_EVENT_NAME != schedule ]]; then echo yes; return; fi
  # If GitHub doesn't answer, one recorder too many is better than none.
  others=$(younger "$half") || others=0
  if [[ $others == 0 ]]; then echo yes; else echo no; fi
}

# Starts from the branch as it is now, adds this job's file and pushes. Fails if another job pushed in between.
put() {
  local log=$1 dir=$2 mine found=0
  mine=$dir/logs/$(basename "$log")
  git init -q -b "$branch" "$dir" || return 1
  git ls-remote --exit-code --heads "$remote" "$branch" >/dev/null || found=$?
  if ((found == 0)); then
    git -C "$dir" fetch -q --depth 1 "$remote" "$branch" && git -C "$dir" reset -q --hard FETCH_HEAD || return 1
  elif ((found != 2)); then
    return 1 # 2: there is no such branch yet. Anything else: no answer
  fi
  cp -R "$dir_/live-log/." "$dir" && mkdir -p "$dir/logs" || return 1
  if [[ -f $mine ]] && ! cmp -s -n "$(wc -c <"$mine")" "$mine" "$log"; then
    echo "::error::$(basename "$log") on the branch is not the beginning of this job's log" >&2
    return 1
  fi
  # Whole lines only: the recorder may be writing the next one.
  head -n "$(wc -l <"$log")" "$log" >"$mine" || return 1
  if [[ -f scripts/forward-score.ts ]]; then
    env -u GH_TOKEN -u GIT_CONFIG_VALUE_0 node scripts/forward-score.ts --logs "$dir/logs" --json "$dir/summary.json" >/dev/null || echo "::warning::the running count was not updated" >&2
  fi
  git -C "$dir" add -A || return 1
  if git -C "$dir" diff --cached --quiet; then return 0; fi
  git -C "$dir" -c user.name="${FORWARD_AUTHOR:-github-actions[bot]}" -c user.email="${FORWARD_EMAIL:-41898282+github-actions[bot]@users.noreply.github.com}" \
    commit -q -m "Rounds up to $(date -u '+%F %H:%M') UTC" || return 1
  git -C "$dir" push -q "$remote" "HEAD:refs/heads/$branch"
}

publish() {
  local try dir
  for try in 1 2 3 4 5 6; do
    dir=$(mktemp -d)
    if put "$1" "$dir"; then rm -rf "$dir"; return 0; fi
    rm -rf "$dir"
    echo "push $try did not go through, starting again from the branch as it is now" >&2
    sleep $((try * 3 + RANDOM % 8))
  done
  return 1
}

record() {
  local log=$RUNNER_TEMP/github-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT.jsonl pause=60 waited recorder
  SECONDS=0
  env -u GH_TOKEN -u GIT_CONFIG_VALUE_0 node scripts/forward-record.ts --out "$log" --name "github-$GITHUB_RUN_ID" --minutes "$minutes" &
  recorder=$!
  while kill -0 "$recorder" 2>/dev/null; do
    # The first push comes early, so a job that can't push is seen at once.
    for ((waited = 0; waited < (pause < every ? pause : every); waited += 5)); do
      kill -0 "$recorder" 2>/dev/null || break
      sleep 5
    done
    pause=$every
    publish "$log" || echo "::warning::the log was not pushed, trying again in $every s"
    # Asked again every time, so a start that failed or was taken for one that worked is made up for.
    if ((SECONDS > half && $(seconds_left) > 900)) && [[ $(younger "$SECONDS") == 0 ]]; then
      gh workflow run "$workflow" -R "$GITHUB_REPOSITORY" --ref "${GITHUB_REF_NAME:-main}" || echo "::warning::could not start the next recorder"
    fi
  done
  publish "$log"
  wait "$recorder"
}

case ${1:-} in
  needed) needed ;;
  record) record ;;
  publish) publish "$2" ;;
  *) echo "usage: forward-job.sh needed | record | publish <log>" >&2; exit 2 ;;
esac
