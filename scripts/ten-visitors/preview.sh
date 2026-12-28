#!/usr/bin/env bash
# Builds the site from a branch and serves it on this machine, so that the visitors can try a version that is not online yet.
#   bash preview.sh <branch> [<branch>]   the second one gives the addresses of the test pools
#   bash preview.sh ''                      the site that is online: only gets the addresses it uses, which are those on main
set -euo pipefail
here=$(git rev-parse --show-toplevel) there=${RUNNER_TEMP:-/tmp}/preview
if [ -z "$1" ]; then
  mkdir -p "$there"
  git fetch -q --depth 1 origin refs/heads/main
  for f in testnet-worst-visitors testnet-door testnet; do git show "FETCH_HEAD:deployments/$f.json" > "$there/$f.json"; done
  [ -z "${GITHUB_ENV:-}" ] || echo "FIREBREAK_DEPLOYMENTS=$there" >> "$GITHUB_ENV"
  exit
fi
git fetch -q --depth 1 origin "refs/heads/$1"
git worktree add -f "$there" FETCH_HEAD
cd "$there"
echo "The site at $(git log -1 --format='%H %s')"
version="branch $1, commit $(git rev-parse --short HEAD), not online yet"
if [ -n "${2:-}" ]; then
  git fetch -q --depth 1 origin "refs/heads/$2"
  for f in testnet-worst-visitors testnet-door; do git show "FETCH_HEAD:deployments/$f.json" > "deployments/$f.json"; done
  version="$version, with the test pools of branch $2, commit $(git rev-parse --short FETCH_HEAD)"
fi
npm ci --no-audit --no-fund --ignore-scripts --prefix packages/sdk
cd packages/web
npm ci --no-audit --no-fund
npm run build
nohup npx vite preview --port 4173 --strictPort > "$there/preview.log" 2>&1 &
for _ in $(seq 30); do curl -sf -o /dev/null http://localhost:4173 && break; sleep 1; done
curl -sf -o /dev/null http://localhost:4173
[ -z "${GITHUB_ENV:-}" ] || printf '%s\n' "SITE=http://localhost:4173" "VERSION=$version" "FIREBREAK_DEPLOYMENTS=$there/deployments" >> "$GITHUB_ENV"
cd "$here"
