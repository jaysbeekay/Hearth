#!/usr/bin/env bash
# Makes a worktree that can run the checks: a new branch from the latest main,
# dependencies, the Prisma client and the test browser.
#
#   scripts/new-worktree.sh <branch> [start point, default origin/main]
#
# It is made in .claude/worktrees/, named after the branch.
set -euo pipefail

branch=${1:?"Usage: scripts/new-worktree.sh <branch> [start point]"}
root=$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")
dir="$root/.claude/worktrees/${branch//\//-}"

git fetch --quiet origin
git worktree add --no-track -b "$branch" "$dir" "${2:-origin/main}"
cd "$dir"

# On a Mac, a clone of another checkout's packages takes no time or disk
# space. It is only right when that checkout has the same lockfile and its
# install is up to date with it, with the development packages.
if [[ $(uname) == Darwin && -x "$root/node_modules/.bin/vitest" &&
  -f "$root/node_modules/.package-lock.json" &&
  ! "$root/package-lock.json" -nt "$root/node_modules/.package-lock.json" ]] &&
  cmp -s package-lock.json "$root/package-lock.json"; then
  cp -cR "$root/node_modules" node_modules
else
  npm ci
fi
npx prisma generate
npx playwright install chromium

echo "Ready: $dir"
