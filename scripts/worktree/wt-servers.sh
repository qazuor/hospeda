#!/usr/bin/env bash
# wt-servers.sh start <port1> <port2> ...   — start each server in servers[] order
# wt-servers.sh stop                          — kill all tracked servers (process group)
# Each server runs in its own process group (setsid) so cleanup kills the whole tree
# (pnpm -> vite/astro/tsx), not just the wrapper. Run from INSIDE the worktree.
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=/dev/null
source "$HERE/wt-config.sh"
ROOT="$(wt_root)"; CFG="$(wt_config_path)"
QZ_CFG="$(wt_qz_config_path)"
[ -f "$CFG" ] || [ -f "$QZ_CFG" ] || { echo "NO_CONFIG"; exit 2; }
ACTION="${1:?usage: wt-servers.sh start <ports...> | stop}"
LOGDIR="$(wt_state_dir)/wt-logs"; mkdir -p "$LOGDIR"

state_add_server() { # name port pid log
  local f tmp; f="$(wt_state_path)"; wt_state_ensure; tmp=$(mktemp)
  jq --arg n "$1" --argjson p "$2" --argjson pid "$3" --arg log "$4" \
    '.servers += [{name:$n,port:$p,pid:$pid,log:$log}]' "$f" >"$tmp" && mv "$tmp" "$f"
}

# --- stop helpers ---
# A dev server can outlive one SIGTERM to its process group: some ignore it (the
# admin's vite did), and a child can leave the group. `stop` therefore escalates
# to SIGKILL after a grace period and also reaps listeners on the server's port,
# but only those whose working directory is inside THIS worktree, so a server of
# another worktree that took the port is never touched.
STOP_GRACE_SECONDS="${WT_STOP_GRACE_SECONDS:-5}"
ROOT_REAL="$(realpath "$ROOT" 2>/dev/null || echo "$ROOT")"

# Pids listening on <port> whose cwd is inside this worktree.
worktree_port_pids() {
  local port="$1" p cwd
  [ -n "$port" ] && [ "$port" != "null" ] || return 0
  command -v ss >/dev/null 2>&1 || return 0
  ss -ltnpH "sport = :$port" 2>/dev/null | grep -o 'pid=[0-9]*' | cut -d= -f2 | sort -u |
    while read -r p; do
      cwd="$(readlink "/proc/$p/cwd" 2>/dev/null)" || continue
      cwd="${cwd% (deleted)}"
      case "$cwd" in "$ROOT_REAL"|"$ROOT_REAL"/*) echo "$p" ;; esac
    done
}

# True while the server's group, its leader, or one of its port listeners lives.
server_alive() {
  local pid="$1" port="$2"
  kill -0 "-$pid" 2>/dev/null && return 0
  kill -0 "$pid" 2>/dev/null && return 0
  [ -n "$(worktree_port_pids "$port")" ]
}

# Send <signal> to the server's group, its leader and its port listeners.
signal_server() {
  local sig="$1" pid="$2" port="$3" p
  kill "-$sig" "-$pid" 2>/dev/null
  kill "-$sig" "$pid" 2>/dev/null
  for p in $(worktree_port_pids "$port"); do kill "-$sig" "$p" 2>/dev/null; done
  return 0
}

# Poll every 0.2s for up to <seconds>; succeed as soon as the server is gone.
wait_server_gone() {
  local pid="$1" port="$2" seconds="$3" i
  for ((i = 0; i < seconds * 5; i++)); do
    server_alive "$pid" "$port" || return 0
    sleep 0.2
  done
  ! server_alive "$pid" "$port"
}

case "$ACTION" in
  start)
    shift
    if [ -f "$QZ_CFG" ] && jq -e '.servers | length > 0' "$QZ_CFG" >/dev/null 2>&1; then
      mapfile -t NAMES < <(jq -r '.servers[].id' "$QZ_CFG")
    else
      mapfile -t NAMES < <(jq -r '.servers[].name' "$CFG")
    fi
    [ "$#" -lt "${#NAMES[@]}" ] && { echo "need ${#NAMES[@]} ports (one per server)"; exit 1; }
    wt_state_apply '.servers = []'
    i=0
    for name in "${NAMES[@]}"; do
      i=$((i+1)); port="${!i}"
      if [ -f "$QZ_CFG" ] && jq -e '.servers | length > 0' "$QZ_CFG" >/dev/null 2>&1; then
        method="env"
        startcmd="$(jq -r ".servers[$((i-1))].start // empty" "$QZ_CFG")"
        portenv="$(jq -r ".servers[$((i-1))].portEnv // empty" "$QZ_CFG")"
      else
        method="$(jq -r ".servers[$((i-1))].portMethod // \"flag\"" "$CFG")"
        startcmd="$(jq -r ".servers[$((i-1))].startCmd" "$CFG")"
        portenv="$(jq -r ".servers[$((i-1))].portEnvVar // empty" "$CFG")"
      fi
      cmd="${startcmd//\{port\}/$port}"
      log="$LOGDIR/${name}.log"
      if [ "$method" = "env" ] && [ -n "$portenv" ]; then
        setsid env "$portenv=$port" bash -c "cd '$ROOT' && exec $cmd" >"$log" 2>&1 < /dev/null &
      else
        setsid bash -c "cd '$ROOT' && exec $cmd" >"$log" 2>&1 < /dev/null &
      fi
      pid=$!
      state_add_server "$name" "$port" "$pid" "$log"
      echo "started $name on :$port (pgid $pid) → $log"
    done
    echo "Servers launching. Logs: $LOGDIR/. Health-check before driving the browser."
    ;;

  stop)
    f="$(wt_state_path)"
    [ -f "$f" ] || { echo "no state file"; exit 0; }
    failed=0
    while read -r pid name port; do
      [ -z "$pid" ] && continue
      if ! server_alive "$pid" "$port"; then
        echo "$name (pgid $pid) not running"
        continue
      fi
      # SIGTERM the whole process group (negative pid) plus its port listeners,
      # then confirm it actually exited before reporting it stopped.
      signal_server TERM "$pid" "$port"
      if wait_server_gone "$pid" "$port" "$STOP_GRACE_SECONDS"; then
        echo "stopped $name (pgid $pid)"
        continue
      fi
      echo "  $name still running ${STOP_GRACE_SECONDS}s after SIGTERM — sending SIGKILL"
      signal_server KILL "$pid" "$port"
      if wait_server_gone "$pid" "$port" 2; then
        echo "stopped $name (pgid $pid, needed SIGKILL)"
      else
        echo "ERROR: $name (pgid $pid) is still running after SIGKILL"
        failed=1
      fi
    done < <(jq -r '.servers[]? | "\(.pid) \(.name) \(.port)"' "$f")
    wt_state_apply '.servers = []'
    exit "$failed"
    ;;

  *) echo "unknown action: $ACTION"; exit 1 ;;
esac
