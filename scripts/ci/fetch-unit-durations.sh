#!/usr/bin/env bash
# Downloads the unit shards' `durations.csv` artifacts of recent green CI runs
# (HOS-2799 F9, T-9.2), one directory per run, for scripts/ci/build-test-durations.ts.
#
# Usage: scripts/ci/fetch-unit-durations.sh <out-dir> [<runs to scan>]
#
# - Scans the newest successful `ci.yml` runs (default 30), of any event: a turbo
#   cache hit writes no report, so pushes alone would leave rarely-changed packages
#   without samples, and PR runs are where most packages miss the cache.
# - Skips runs that took the coverage path (they upload `coverage-shard-*`):
#   instrumentation slows files unevenly, so those durations do not predict a
#   no-coverage shard.
# - Prints the run directories newest first, one per line, ready to pass to the
#   builder in that order.
#
# Needs `gh` authenticated (GH_TOKEN in CI) and `jq`.
set -euo pipefail

out_dir="${1:?usage: fetch-unit-durations.sh <out-dir> [<runs to scan>]}"
scan="${2:-30}"
repo="${GITHUB_REPOSITORY:-qazuor/hospeda}"
mkdir -p "$out_dir"

run_ids="$(gh run list -R "$repo" --workflow ci.yml --status success --limit "$scan" \
    --json databaseId --jq '.[].databaseId')"

n=0
for run_id in $run_ids; do
    artifacts="$(gh api "repos/$repo/actions/runs/$run_id/artifacts?per_page=100" \
        --jq '[.artifacts[] | select(.expired | not) | .name]')"
    if jq -e 'any(.[]; startswith("coverage-shard-"))' <<<"$artifacts" >/dev/null; then
        continue
    fi
    names="$(jq -r '[.[] | select(startswith("vitest-report-test-unit-"))] | unique | .[]' <<<"$artifacts")"
    [ -z "$names" ] && continue
    n=$((n + 1))
    dir="$out_dir/$(printf '%03d' "$n")-$run_id"
    mkdir -p "$dir"
    for name in $names; do
        gh run download "$run_id" -R "$repo" -n "$name" -D "$dir/$name" >/dev/null
    done
    echo "$dir"
done
