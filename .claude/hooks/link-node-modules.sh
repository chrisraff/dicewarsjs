#!/usr/bin/env bash
# Share installed dependencies only between checkouts with the same lockfile.
# SessionStart is best effort. Never replace an existing file or link.
set -u

top=$(git rev-parse --show-toplevel 2>/dev/null) || exit 0
common=$(git rev-parse --git-common-dir 2>/dev/null) || exit 0
main=$(cd "$(dirname "$common")" && pwd -P) || exit 0
[[ "$top" -ef "$main" ]] && exit 0

deps="$top/node_modules"
if [[ -L "$deps" ]]; then
  if [[ ! -d "$deps" ]] || ! cmp -s "$top/package-lock.json" "$main/package-lock.json"; then
    echo "Check the existing node_modules link. For a private install, run unlink node_modules && npm ci from the worktree root."
  fi
elif [[ ! -e "$deps" && -d "$main/node_modules" ]]; then
  if ! cmp -s "$top/package-lock.json" "$main/package-lock.json"; then
    echo "Lockfiles differ or are missing. Run npm ci in this worktree."
  elif ln -s "$main/node_modules" "$deps"; then
    echo "Linked node_modules to $main/node_modules. Run unlink node_modules before installing packages here."
  else
    echo "Could not link node_modules. Check $deps before installing packages."
  fi
fi
exit 0
