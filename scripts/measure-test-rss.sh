#!/usr/bin/env bash
# measure-test-rss.sh <cmd...>
#
# HOS-2801 (F0, T-0.9). Runs a command in its own session and samples every
# process of that session every 0.5 s, so the peak RSS is the SUM over everything
# the command spawned (vitest workers, pnpm, turbo). `/usr/bin/time -v` alone
# reports only the largest single process, so it is printed as a secondary number
# (spec HOS-2799 rule L-3).
#
# Caveats:
# - It samples the SESSION (`ps -g <id>` selects by session or group, and `setsid`
#   makes both equal to the child's pid), not strictly the process group. A process
#   that calls setsid itself escapes the count.
# - RSS counts shared pages once per process, so the sum overcounts memory that
#   forked workers share. Read it as an upper bound, comparable run to run.
#
# Usage:   bash scripts/measure-test-rss.sh pnpm --filter @repo/payments exec vitest run fake-
#
# Output (stderr, so the command's own stdout stays clean):
#   peak_rss_mb=<sum of RSS at the busiest sample, MB> peak_procs=<max process count> wall_s=<seconds>
#   time_max_rss_mb=<GNU time "Maximum resident set size", MB>   (or "unavailable")
#
# Exit code: the command's own exit code; 2 for a usage error; 128+N when the
# script itself is interrupted by signal N (the command is then terminated:
# TERM to the session, KILL after a 2 s grace).

# shellcheck disable=SC2317  # functions are reached through traps
set -u

if [ "$#" -eq 0 ]; then
  echo "usage: $0 <cmd...>" >&2
  exit 2
fi

INTERVAL=0.5
GRACE_S=2
TIME_BIN=/usr/bin/time
TIME_OUT=""
PID=""
PGID=""

# GNU time only: BSD or busybox `time` has no -v/-o.
if [ -x "$TIME_BIN" ] && "$TIME_BIN" --version 2>&1 | grep -q "GNU"; then
  TIME_OUT="$(mktemp)"
  CMD=("$TIME_BIN" -v -o "$TIME_OUT" "$@")
else
  echo "measure-test-rss: GNU $TIME_BIN not available; time_max_rss_mb will be unavailable" >&2
  CMD=("$@")
fi

session_alive() {
  [ -n "$PGID" ] && [ -n "$(ps -o pid= -g "$PGID" 2>/dev/null)" ]
}

# TERM the whole session, then KILL whatever is left after the grace period.
terminate() {
  session_alive || return 0
  kill -TERM -- "-$PGID" 2>/dev/null
  local waited=0
  while session_alive && [ "$waited" -lt $((GRACE_S * 2)) ]; do
    sleep 0.5
    waited=$((waited + 1))
  done
  session_alive && kill -KILL -- "-$PGID" 2>/dev/null
  return 0
}

cleanup() {
  [ -n "$TIME_OUT" ] && rm -f "$TIME_OUT"
  terminate
}

on_signal() {
  local code="$1"
  terminate
  exit "$code"
}

trap cleanup EXIT
trap 'on_signal 130' INT
trap 'on_signal 143' TERM
trap 'on_signal 129' HUP

START="$(date +%s.%N)"
setsid "${CMD[@]}" &
PID=$!
# After setsid the child leads its own session, so its PGID (and SID) is its PID.
# Read it back instead of assuming, in case setsid had to fork.
PGID="$(ps -o pgid= -p "$PID" 2>/dev/null | tr -d ' ')"
PGID="${PGID:-$PID}"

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
fi

echo "peak_rss_mb=$PEAK_MB peak_procs=$PEAK_PROCS wall_s=$WALL" >&2
echo "time_max_rss_mb=$TIME_MAX" >&2
exit "$STATUS"
