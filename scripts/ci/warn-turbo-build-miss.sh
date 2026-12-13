#!/usr/bin/env bash
# HOS-2802 T-1.2: warn when a test step had to re-run a `build` task.
#
# The test jobs download the `build-outputs` artifact (it carries `.turbo`), so every
# `build` task must replay from cache. A miss means the test step hashed its builds
# differently from the Build job (a `-- <args>` passthrough, or a variable that turbo
# hashes, such as one in `globalEnv`) and rebuilt the monorepo. The step still passes;
# this only makes the regression visible instead of silently slow.
#
# turbo 2.11 prints a task's cache line in one of two shapes:
#   - under GitHub Actions (GITHUB_ACTIONS=true) the output is grouped, and the line
#     carries no task name:
#         ::group::@repo/schemas:build
#         cache miss, executing eaa264b0efbfbf97
#   - elsewhere every line is prefixed:
#         @repo/schemas:build: cache miss, executing eaa264b0efbfbf97
# A hit reads `cache hit, replaying logs <hash>` and a forced run `cache bypass`; neither
# warns. Only a `cache miss` on a task whose name ends in `:build` does.
#
# Usage: warn-turbo-build-miss.sh <turbo-log-file>
# Exit:  always 0 (a warning, never a gate).
set -u

log="${1:?usage: warn-turbo-build-miss.sh <turbo-log-file>}"

# No log means the test step was skipped (the legs run different steps): nothing to check.
if [ ! -f "$log" ]; then
  exit 0
fi

group_re='^::group::(.+)$'
prefixed_re='^([^ ]+:build): cache miss'
current=""
missed=()

while IFS= read -r line || [ -n "$line" ]; do
  line="${line%$'\r'}"
  if [[ "$line" =~ $group_re ]]; then
    current="${BASH_REMATCH[1]}"
  elif [[ "$line" == "::endgroup::" ]]; then
    current=""
  elif [[ "$line" == "cache miss"* ]]; then
    if [[ "$current" == *":build" ]]; then
      missed+=("$current")
      current=""
    fi
  elif [[ "$line" =~ $prefixed_re ]]; then
    missed+=("${BASH_REMATCH[1]}")
  fi
done <"$log"

if [ "${#missed[@]}" -gt 0 ]; then
  list="$(printf '%s, ' "${missed[@]}")"
  list="${list%, }"
  echo "::warning::${#missed[@]} build task(s) missed the turbo cache in a test step (expected 0 after the Build job): ${list}. The test step hashed its builds differently from the Build job. See HOS-2802 T-1.2."
fi
exit 0
