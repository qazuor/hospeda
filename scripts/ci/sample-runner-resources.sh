#!/usr/bin/env bash
# HOS-2799 T-5.7: sample the runner's memory and the integration Postgres' connections
# while an integration leg runs, then report the peaks in the job summary.
#
# The integration suites run 3 vitest workers each (the `packages` leg runs three
# suites at once through turbo, so 9 workers), and every worker opens its own pools on
# its own cloned database. This log is how a leg's peak memory (risk R-F5-1/R-F5-4:
# runner OOM) and peak connection count (against `max_connections`) are measured
# instead of guessed.
#
# Usage:
#   sample-runner-resources.sh start  <log> [postgres-container-id]
#       Writes a header and starts a detached sampler: one line every
#       SAMPLE_INTERVAL_SECONDS (default 10). Returns at once.
#   sample-runner-resources.sh report <log> [title]
#       Stops the sampler, prints the peaks, and appends them to $GITHUB_STEP_SUMMARY
#       when it is set.
#
# Log line: `<epoch-seconds> <used-MB> <total-MB> <connections>`, where used is
# MemTotal - MemAvailable from /proc/meminfo, and connections counts the client
# backends of the Postgres container other than the sampler's own (`-` when it could
# not be read). Header lines start with `#`.
#
# Exit: always 0. This is a measurement, never a gate: nothing here may fail a leg.
set -u

usage='usage: sample-runner-resources.sh <start|report|loop> <log> [arg]'
command="${1:-}"
log="${2:-}"
if [ -z "$command" ] || [ -z "$log" ]; then
  echo "$usage" >&2
  exit 0
fi

interval="${SAMPLE_INTERVAL_SECONDS:-10}"
# A leg's job timeout is 30 min; the cap only stops a sampler nobody reported on.
max_samples="${SAMPLE_MAX_COUNT:-720}"

# Prints `<used-MB> <total-MB>`, or `- -` when /proc/meminfo cannot be read.
memory_mb() {
  awk '/^MemTotal:/ { total = $2 } /^MemAvailable:/ { avail = $2 }
       END { if (total > 0) printf "%d %d", (total - avail) / 1024, total / 1024; else printf "- -" }' \
    /proc/meminfo 2>/dev/null || printf -- '- -'
}

# Prints the client-backend count of the Postgres container, or `-`.
connections() {
  local container="$1" count=''
  if [ -n "$container" ]; then
    count="$(timeout 5 docker exec "$container" psql -U hospeda_user -d postgres -tAc \
      "SELECT count(*) FROM pg_stat_activity WHERE backend_type = 'client backend' AND pid <> pg_backend_pid()" \
      2>/dev/null | tr -d '[:space:]')"
  fi
  case "$count" in
    '' | *[!0-9]*) printf -- '-' ;;
    *) printf '%s' "$count" ;;
  esac
}

case "$command" in
  start)
    container="${3:-}"
    {
      echo "# sampler started $(date -u +%Y-%m-%dT%H:%M:%SZ), every ${interval}s"
      if [ -n "$container" ]; then
        max="$(timeout 5 docker exec "$container" psql -U hospeda_user -d postgres -tAc 'SHOW max_connections' 2>/dev/null | tr -d '[:space:]')"
        echo "# max_connections=${max:-unknown}"
      fi
    } >>"$log" 2>/dev/null
    # Detached and with every stream closed, so the step does not wait on it.
    nohup bash "$0" loop "$log" "$container" </dev/null >/dev/null 2>&1 &
    echo "$!" >"$log.pid" 2>/dev/null
    echo "resource sampler started (pid $!), log: $log"
    ;;
  loop)
    container="${3:-}"
    n=0
    while [ "$n" -lt "$max_samples" ]; do
      echo "$(date +%s) $(memory_mb) $(connections "$container")" >>"$log" 2>/dev/null
      n=$((n + 1))
      sleep "$interval"
    done
    ;;
  report)
    title="${3:-Runner resources}"
    if [ -f "$log.pid" ]; then
      kill "$(cat "$log.pid" 2>/dev/null)" 2>/dev/null
      rm -f "$log.pid"
    fi
    if [ -f "$log" ]; then
      summary="$(awk '
        /^# max_connections=/ { split($0, kv, "="); maxconn = kv[2]; next }
        /^#/ || NF < 4 { next }
        {
          n++
          if (n == 1) first = $1
          last = $1
          if ($2 ~ /^[0-9]+$/ && $2 + 0 >= peak_used) { peak_used = $2 + 0; used_at = $1; total = $3 }
          if ($4 ~ /^[0-9]+$/ && $4 + 0 >= peak_conn) { peak_conn = $4 + 0; conn_at = $1; seen_conn = 1 }
        }
        END {
          if (n == 0) { print "no samples recorded"; exit }
          printf "- samples: %d over %ds\n", n, last - first
          if (total != "") printf "- peak used memory: **%d MB** of %d MB (at +%ds)\n", peak_used, total, used_at - first
          else print "- peak used memory: unknown"
          if (seen_conn) printf "- peak Postgres client connections: **%d** of max_connections %s (at +%ds)\n", peak_conn, (maxconn == "" ? "unknown" : maxconn), conn_at - first
          else print "- peak Postgres client connections: unknown"
        }' "$log" 2>/dev/null)"
    else
      summary='no samples recorded (the sampler did not start)'
    fi
    if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
      printf '### %s\n\n%s\n\n' "$title" "$summary" >>"$GITHUB_STEP_SUMMARY" 2>/dev/null
    fi
    printf '%s\n%s\n' "$title" "$summary"
    ;;
  *)
    echo "$usage" >&2
    ;;
esac
exit 0
