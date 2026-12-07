#!/usr/bin/env bash
# HOS-2802 T-1.2: warn when a test step had to re-run a `build` task.
#
# The test jobs download the `build-outputs` artifact (it carries `.turbo`), so every
# `build` task must replay from cache. A miss means the test step hashed its builds
# differently from the Build job (typically a `-- <args>` passthrough, which turbo
# hashes into every task of the run) and rebuilt the monorepo. The step still passes;
# this only makes the regression visible instead of silently slow.
#
# turbo 2.x prints one line per task: `<package>:build: cache miss, executing <hash>`
# and `<package>:build: cache hit, replaying logs <hash>`.
#
# Usage: warn-turbo-build-miss.sh <turbo-log-file>
# Exit:  always 0 (a warning, never a gate).
set -u

log="${1:?usage: warn-turbo-build-miss.sh <turbo-log-file>}"

# No log means the test step was skipped (the legs run different steps): nothing to check.
if [ ! -f "$log" ]; then
  exit 0
fi

misses="$(grep -E ':build: cache miss' "$log" || true)"
if [ -n "$misses" ]; then
  count="$(printf '%s\n' "$misses" | wc -l | tr -d ' ')"
  echo "::warning::$count build task(s) missed the turbo cache in a test step (expected 0 after the Build job): the test step hashed its builds differently from the Build job. See HOS-2802 T-1.2."
  printf '%s\n' "$misses"
fi
exit 0
