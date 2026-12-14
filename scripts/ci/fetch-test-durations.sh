#!/usr/bin/env bash
# Downloads the `durations.csv` artifacts of one test suite from recent green CI runs
# (HOS-2799 F9, T-9.2), one directory per run, for scripts/ci/build-test-durations.ts.
#
# Usage: scripts/ci/fetch-test-durations.sh <out-dir> [<runs to scan>] [<suite>]
#
# - <suite> is `unit` (default; the `vitest-report-test-unit-*` artifacts of the unit
#   shards) or `integration` (the `vitest-report-test-integration-*` artifacts of the
#   integration legs). One suite per call: the builder writes each suite to its own
#   directory, so their reports must never land in the same run directory.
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
# - Reads only runs whose head is in this repository. The repository is public, so a
#   pull request from a fork runs ci.yml too, and its artifacts are whatever that fork
#   chose to upload. The builder also validates every row (package names, paths,
#   durations), so this filter is the first of two defences, not the only one.
#
# Needs `gh` authenticated (GH_TOKEN in CI) and `jq`.
set -euo pipefail

out_dir="${1:?usage: fetch-test-durations.sh <out-dir> [<runs to scan>] [<suite>]}"
scan="${2:-30}"
suite="${3:-unit}"
repo="${GITHUB_REPOSITORY:-qazuor/hospeda}"
if ! [[ "$scan" =~ ^[0-9]+$ ]] || [ "$scan" -lt 1 ] || [ "$scan" -gt 100 ]; then
    echo "runs to scan must be an integer from 1 to 100, got '$scan'" >&2
    exit 2
fi
case "$suite" in
    unit | integration) ;;
    *)
        echo "suite must be 'unit' or 'integration', got '$suite'" >&2
        exit 2
        ;;
esac
prefix="vitest-report-test-$suite-"
mkdir -p "$out_dir"

run_ids="$(gh api "repos/$repo/actions/workflows/ci.yml/runs?status=success&per_page=$scan" \
    --jq ".workflow_runs[] | select(.head_repository.full_name == \"$repo\") | .id")"

n=0
for run_id in $run_ids; do
    artifacts="$(gh api "repos/$repo/actions/runs/$run_id/artifacts?per_page=100" \
        --jq '[.artifacts[] | select(.expired | not) | .name]')"
    if jq -e 'any(.[]; startswith("coverage-shard-"))' <<<"$artifacts" >/dev/null; then
        continue
    fi
    names="$(jq -r --arg prefix "$prefix" '[.[] | select(startswith($prefix))] | unique | .[]' <<<"$artifacts")"
    [ -z "$names" ] && continue
    n=$((n + 1))
    dir="$out_dir/$(printf '%03d' "$n")-$run_id"
    mkdir -p "$dir"
    for name in $names; do
        gh run download "$run_id" -R "$repo" -n "$name" -D "$dir/$name" >/dev/null
    done
    echo "$dir"
done
