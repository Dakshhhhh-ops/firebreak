#!/usr/bin/env bash
# A job of .github/workflows/ten-users.yml.
#   ten-users-job.sh run <name>       one run of eval/ten-users/run.json. Its log goes to the branch sim-users-log every 10 minutes, so a job that dies loses little
#   ten-users-job.sh publish <log>    puts a log there once
set -euo pipefail
cd "$(dirname "$0")/.."
export GIT_TERMINAL_PROMPT=0
branch=sim-users-log remote=https://github.com/${GITHUB_REPOSITORY:-}
# The token goes to git through the environment, so it is in no command line and no file.
export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=http.https://github.com/.extraheader
GIT_CONFIG_VALUE_0="AUTHORIZATION: basic $(printf 'x-access-token:%s' "${GH_TOKEN:-}" | base64 -w0)"
export GIT_CONFIG_VALUE_0
# Without a limit, one connection that hangs would hold up every later push.
git() { timeout 120 git "$@"; }

# Starts from the branch as it is now, adds this job's file and pushes. If the other job was faster, the push fails and `publish` starts again.
put() {
  local log=$1 dir=$2 found=0
  git init -q -b "$branch" "$dir" || return 1
  git ls-remote --exit-code --heads "$remote" "$branch" >/dev/null || found=$?
  if ((found == 0)); then
    git -C "$dir" fetch -q --depth 1 "$remote" "$branch" && git -C "$dir" reset -q --hard FETCH_HEAD || return 1
  elif ((found != 2)); then
    return 1 # 2: there is no such branch yet. Anything else: no answer
  fi
  mkdir -p "$dir/logs" && cp eval/forward/live-log/vercel.json "$dir" || return 1
  # Whole lines only: the next one may be half written.
  head -n "$(wc -l <"$log")" "$log" >"$dir/logs/$(basename "$log")" || return 1
  git -C "$dir" add -A || return 1
  if git -C "$dir" diff --cached --quiet; then return 0; fi
  git -C "$dir" -c user.name="github-actions[bot]" -c user.email="41898282+github-actions[bot]@users.noreply.github.com" \
    commit -q -m "$(basename "$log" .jsonl) up to $(date -u '+%F %H:%M') UTC" || return 1
  git -C "$dir" push -q "$remote" "HEAD:refs/heads/$branch"
}

publish() {
  local try dir
  for try in 1 2 3 4 5; do
    dir=$(mktemp -d)
    if put "$1" "$dir"; then rm -rf "$dir"; return 0; fi
    rm -rf "$dir"
    echo "push $try did not go through, starting again from the branch as it is now" >&2
    sleep $((try * 5 + RANDOM % 5))
  done
  return 1
}

run() {
  local log=$RUNNER_TEMP/$1-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT.jsonl pause=420 waited users failed=0
  : >"$log"
  env -u GH_TOKEN -u GIT_CONFIG_VALUE_0 node scripts/ten-users.ts run "$1" "$log" &
  users=$!
  while kill -0 "$users" 2>/dev/null; do
    # Opening the pools takes five minutes. The first push comes soon after, so a job that can't push is seen early.
    for ((waited = 0; waited < pause; waited += 5)); do
      kill -0 "$users" 2>/dev/null || break
      sleep 5
    done
    pause=600
    publish "$log" || echo "::warning::the log was not pushed, trying again in $pause s"
  done
  wait "$users" || failed=1
  publish "$log" || failed=1
  node scripts/ten-users.ts count "$log" || failed=1
  return "$failed"
}

case ${1:-} in
  run) run "$2" ;;
  publish) publish "$2" ;;
  *) echo "usage: ten-users-job.sh run <name> | publish <log>" >&2; exit 2 ;;
esac
