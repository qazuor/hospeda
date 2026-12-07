#!/usr/bin/env bash
# measure-test-rss.sh <cmd...>
#
# HOS-2801 (F0, T-0.9). Runs a command in its own session and samples the whole
# process group every 0.5 s, so the peak RSS is the SUM over every process the
# command spawned (vitest workers, pnpm, turbo). `/usr/bin/time -v` alone reports
# only the largest single process, so it is printed as a secondary number
# (spec HOS-2799 rule L-3).
#
# Usage:   bash scripts/measure-test-rss.sh pnpm --filter @repo/payments exec vitest run fake-
#
# Output (stderr, so the command's own stdout stays clean):
#   peak_rss_mb=<sum of RSS at the busiest sample, MB> peak_procs=<max process count> wall_s=<seconds>
#   time_max_rss_mb=<GNU time "Maximum resident set size", MB>   (or "unavailable")
#
# Exit code: the command's own exit code (2 for a usage error).

set -u

if [ "$#" -eq 0 ]; then
  echo "usage: $0 <cmd...>" >&2
  exit 2
fi

INTERVAL=0.5
TIME_BIN=/usr/bin/time
TIME_OUT=""
if [ -x "$TIME_BIN" ]; then
  TIME_OUT="$(mktemp)"
  CMD=("$TIME_BIN" -v -o "$TIME_OUT" "$@")
else
  echo "measure-test-rss: $TIME_BIN not found; time_max_rss_mb will be unavailable" >&2
  CMD=("$@")
fi

START="$(date +%s.%N)"
setsid "${CMD[@]}" &
PID=$!
# After setsid the child leads its own session, so its PGID (and SID) is its PID.
# Read it back instead of assuming, in case setsid had to fork.
PGID="$(ps -o pgid= -p "$PID" 2>/dev/null | tr -d ' ')"
PGID="${PGID:-$PID}"

cleanup() {
  kill -TERM -- "-$PGID" 2>/dev/null
}
trap cleanup INT TERM

PEAK_KB=0
PEAK_PROCS=0

sample() {
  local line kb procs
  line="$(ps -o rss= -g "$PGID" 2>/dev/null | awk '{s+=$1; n++} END {print s+0, n+0}')"
  kb="${line% *}"
  procs="${line#* }"
  [ "$kb" -gt "$PEAK_KB" ] && PEAK_KB="$kb"
  [ "$procs" -gt "$PEAK_PROCS" ] && PEAK_PROCS="$procs"
  return 0
}

while kill -0 "$PID" 2>/dev/null; do
  sample
  sleep "$INTERVAL"
done
wait "$PID"
STATUS=$?
END="$(date +%s.%N)"

WALL="$(awk -v s="$START" -v e="$END" 'BEGIN {printf "%.1f", e - s}')"
PEAK_MB="$(awk -v kb="$PEAK_KB" 'BEGIN {printf "%.1f", kb / 1024}')"

TIME_MAX="unavailable"
if [ -n "$TIME_OUT" ] && [ -f "$TIME_OUT" ]; then
  KB="$(awk -F': ' '/Maximum resident set size/ {print $2}' "$TIME_OUT")"
  [ -n "$KB" ] && TIME_MAX="$(awk -v kb="$KB" 'BEGIN {printf "%.1f", kb / 1024}')"
  rm -f "$TIME_OUT"
fi

echo "peak_rss_mb=$PEAK_MB peak_procs=$PEAK_PROCS wall_s=$WALL" >&2
echo "time_max_rss_mb=$TIME_MAX" >&2
exit "$STATUS"
