#!/usr/bin/env bash
# template.sh — inspect and build the disposable database template.
#
# Commands:
#   status [db]                 Read manifest and health metadata.
#   fingerprint                 Print the source fingerprint used by the template.
#   stamp <db> <fingerprint>    Record the validated source fingerprint in <db>.
#   build-candidate <name>      Build an isolated template candidate from empty.
#                               <name> must be <template>_candidate_<suffix>.
#                               Exit 2: refused, no DB touched. Exit 1: failed.
#   promote <candidate> [name]  Promote a validated candidate with --confirm.
#
# This script never replaces the active template. Promotion is deliberately a
# separate, reviewed operation because it can invalidate existing clones.
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck disable=SC1091 # wt-config.sh is resolved from this script's directory at runtime.
source "$HERE/wt-config.sh"
ROOT="$(wt_root)"; CFG="$(wt_config_path)"
[ -f "$CFG" ] || { echo "ERROR: no project config"; exit 2; }

ACTION="${1:?usage: template.sh status [db]|stamp <db> <fingerprint>|build-candidate <name>}"
DOCKER="$(jq -r '.db.docker // false' "$CFG")"
CONTAINER="$(wt_qz_cfg '.database.container')"
[ -n "$CONTAINER" ] || CONTAINER="$(jq -r '.db.container // empty' "$CFG")"
DBUSER="$(jq -r '.db.user' "$CFG")"
CONNTMPL="$(jq -r '.db.connStringTemplate' "$CFG")"
TEMPLATE="$(wt_qz_cfg '.database.templateDatabase')"
[ -n "$TEMPLATE" ] || TEMPLATE="$(jq -r '.db.templateDb // empty' "$CFG")"

pg() { if [ "$DOCKER" = "true" ]; then docker exec -i "$CONTAINER" "$@"; else "$@"; fi; }
pgsh() { if [ "$DOCKER" = "true" ]; then docker exec -i "$CONTAINER" bash -c "$1"; else bash -c "$1"; fi; }
conn_for() {
  local name="$1" conn="${CONNTMPL//\{dbname\}/$1}" ip
  if [ "$DOCKER" = "true" ] && command -v docker >/dev/null 2>&1; then
    ip="$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$CONTAINER" 2>/dev/null || true)"
    if [ -n "$ip" ]; then
      conn="$(printf '%s' "$conn" | sed -E "s#(@)[^/:]+:[0-9]+/#\\1${ip}:5432/#")"
    fi
  fi
  printf '%s' "$conn"
}

ensure_manifest_table() {
  local db="$1"
  pgsh "psql -U $DBUSER -d $db -v ON_ERROR_STOP=1 -c \"CREATE SCHEMA IF NOT EXISTS hospeda_tooling; CREATE TABLE IF NOT EXISTS hospeda_tooling.template_manifest (id boolean PRIMARY KEY DEFAULT true CHECK (id), template_name text NOT NULL, source_commit text NOT NULL, fingerprint text NOT NULL, migration_count integer NOT NULL, built_at timestamptz NOT NULL DEFAULT now(), tool_version text NOT NULL);\"" >/dev/null
}

status() {
  local db="${1:-$TEMPLATE}"
  [ -n "$db" ] || { echo "ERROR: template DB is not configured"; exit 1; }
  local tables journal manifest
  tables="$(pgsh "psql -U $DBUSER -d $db -tAc \"SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_name='users'\" 2>/dev/null" 2>/dev/null | tr -d '[:space:]' || true)"
  journal="$(pgsh "psql -U $DBUSER -d $db -tAc \"SELECT CASE WHEN to_regclass('drizzle.__drizzle_migrations') IS NULL THEN 'missing' ELSE count(*)::text END FROM drizzle.__drizzle_migrations\" 2>/dev/null" 2>/dev/null | tr -d '[:space:]' || true)"
  manifest="$(pgsh "psql -U $DBUSER -d $db -tAc \"SELECT json_build_object('template',template_name,'sourceCommit',source_commit,'fingerprint',fingerprint,'migrationCount',migration_count,'builtAt',built_at,'toolVersion',tool_version)::text FROM hospeda_tooling.template_manifest WHERE id=true\" 2>/dev/null" 2>/dev/null | sed '/^$/d' | head -1 || true)"
  printf '{"database":"%s","hasUsers":%s,"migrationJournal":"%s","manifest":%s}\n' \
    "$db" "$([ "${tables:-0}" = 1 ] && echo true || echo false)" "${journal:-missing}" "${manifest:-null}"
}

fingerprint() {
  local fp
  fp="$(wt_template_fingerprint "$ROOT")"
  [ -n "$fp" ] || { echo "ERROR: cannot calculate template fingerprint"; exit 1; }
  printf '%s\n' "$fp"
}

stamp() {
  local db="$1" fp="$2" commit="${3:-unknown}" tool="hospeda-template-v1"
  ensure_manifest_table "$db" || { echo "ERROR: cannot create manifest table"; exit 1; }
  local count
  count="$(pgsh "psql -U $DBUSER -d $db -tAc \"SELECT count(*) FROM drizzle.__drizzle_migrations\" 2>/dev/null" 2>/dev/null | tr -d '[:space:]' || echo 0)"
  pgsh "psql -U $DBUSER -d $db -v ON_ERROR_STOP=1 -c \"INSERT INTO hospeda_tooling.template_manifest (id,template_name,source_commit,fingerprint,migration_count,tool_version) VALUES (true,'$db','$commit','$fp',${count:-0},'$tool') ON CONFLICT (id) DO UPDATE SET template_name=EXCLUDED.template_name,source_commit=EXCLUDED.source_commit,fingerprint=EXCLUDED.fingerprint,migration_count=EXCLUDED.migration_count,built_at=now(),tool_version=EXCLUDED.tool_version;\"" >/dev/null || { echo "ERROR: cannot write template manifest"; exit 1; }
  echo "template manifest written: $db"
}

# preflight_candidate <name> — refuse (exit 2) before any database is touched.
preflight_candidate() {
  local db="$1" base out
  # The build starts by dropping <name>, so only candidate names are accepted: an
  # allowlist also protects worktree DBs and whatever gets added later.
  if [ -z "$TEMPLATE" ] || ! [[ "$db" =~ ^${TEMPLATE}_candidate_[a-z0-9_]+$ ]] || [ "${#db}" -gt 63 ]; then
    echo "ERROR: '$db' is not a candidate name; no database was touched"
    echo "       Use ${TEMPLATE}_candidate_<suffix> (lowercase letters, digits and _, 63 characters at most)"
    exit 2
  fi

  # A candidate built from outdated sources is stale from birth.
  base="$(wt_base_branch)"
  git -C "$ROOT" fetch origin "$base" --quiet 2>/dev/null || {
    echo "ERROR: cannot fetch origin/$base, so this checkout cannot be confirmed as current; no database was touched"
    exit 2
  }
  FP="$(wt_template_fingerprint "$ROOT")"
  if [ -z "$FP" ] || [ "$FP" != "$(wt_template_fingerprint_ref "origin/$base")" ]; then
    echo "ERROR: the schema/seed sources in $ROOT differ from origin/$base; no database was touched"
    echo "       Build the candidate from a worktree cut from origin/$base, with dependencies installed and packages built."
    exit 2
  fi

  # --help loads the seed CLI and its imports, and exits before opening a DB.
  out="$(cd "$ROOT" && pnpm --filter @repo/seed seed --help 2>&1)" || {
    printf '%s\n' "$out"
    echo "ERROR: the seed CLI does not load (see above); no database was touched"
    echo "       Build the packages first: $(wt_qz_cfg '.worktree.build')"
    exit 2
  }
}

# candidate_failed <db> <step> <log> — say what failed here and inside the DB, so
# whoever finds the leftover candidate later knows what it is.
candidate_failed() {
  local db="$1" step="$2" log="$3" note q="'"
  note="Incomplete template candidate: $step failed. Log: $log"
  pg psql -U "$DBUSER" -d postgres -v ON_ERROR_STOP=1 \
    -c "COMMENT ON DATABASE $db IS '${note//$q/$q$q}'" >/dev/null 2>&1 \
    || echo "WARN: could not leave a comment on '$db'"
  echo "ERROR: $step failed; candidate '$db' is incomplete"
  echo "       Full log: $log"
  exit 1
}

build_candidate() {
  local db="$1" commit log rc FP=""
  preflight_candidate "$db"
  commit="$(git -C "$ROOT" rev-parse HEAD 2>/dev/null || echo unknown)"
  # Kept in the main clone so it outlives the worktree that built the candidate.
  log="$(wt_main_root)/.qz/wt-logs/template-$db.log"
  { mkdir -p "$(dirname "$log")" && : > "$log"; } || { echo "ERROR: cannot write $log"; exit 1; }
  echo "Building isolated template candidate: $db"
  pg dropdb -U "$DBUSER" --if-exists "$db" >/dev/null 2>&1 || true
  pg createdb -U "$DBUSER" "$db" || { echo "ERROR: createdb failed"; exit 1; }
  # Process substitution, not a pipe: WT_FAILED_STEP must survive in this shell.
  wt_db_build_from_empty "$ROOT" "$(conn_for "$db")" > >(tee -a "$log") 2>&1
  rc=$?
  wait "$!" 2>/dev/null || true
  [ "$rc" -eq 0 ] || candidate_failed "$db" "$WT_FAILED_STEP" "$log"
  # Subshell: stamp exits on failure, and the candidate still needs its comment.
  ( stamp "$db" "$FP" "$commit" ) || candidate_failed "$db" "manifest" "$log"
  status "$db"
  rm -f "$log" # only a failure needs it, and a full seed log is about 20 MB
  echo "Candidate is isolated; promotion is a separate operation."
}

promote() {
  local candidate="$1" active="${2:-$TEMPLATE}" confirm="${3:-}"
  [ "$confirm" = "--confirm" ] || { echo "ERROR: promotion requires --confirm"; exit 2; }
  [[ "$candidate" =~ ^[a-zA-Z0-9_]+$ && "$active" =~ ^[a-zA-Z0-9_]+$ ]] || { echo "ERROR: invalid database name"; exit 2; }
  local candidate_status journal users backup now
  candidate_status="$(status "$candidate")"
  journal="$(printf '%s' "$candidate_status" | jq -r '.migrationJournal')"
  users="$(printf '%s' "$candidate_status" | jq -r '.hasUsers')"
  if [ "$users" != true ] || [ "$journal" = missing ] || ! [ "${journal:-0}" -gt 0 ] 2>/dev/null; then
    echo "ERROR: candidate is not a validated migrated database"
    printf '%s\n' "$candidate_status"
    exit 1
  fi
  now="$(date -u +%Y%m%dT%H%M%SZ)"; backup="${active}_backup_${now}"
  echo "Promoting $candidate → $active (previous active kept as $backup)"
  # Refuse active connections rather than terminating application sessions.
  if pgsh "psql -U $DBUSER -d postgres -tAc \"SELECT count(*) FROM pg_stat_activity WHERE datname='$active' AND pid <> pg_backend_pid()\"" 2>/dev/null | grep -q '[1-9]'; then
    echo "ERROR: active template has connections; stop template consumers first"
    exit 1
  fi
  if pgsh "psql -U $DBUSER -d postgres -v ON_ERROR_STOP=1 -c \"ALTER DATABASE $active RENAME TO $backup; ALTER DATABASE $candidate RENAME TO $active;\""; then
    pgsh "psql -U $DBUSER -d $active -v ON_ERROR_STOP=1 -c \"UPDATE hospeda_tooling.template_manifest SET template_name='$active', built_at=now() WHERE id=true;\"" >/dev/null \
      || { echo "ERROR: template renamed but manifest metadata could not be synchronized"; exit 1; }
    echo "template promoted; rollback target: $backup"
  else
    echo "ERROR: promotion failed; no template rename completed reliably"
    exit 1
  fi
}

case "$ACTION" in
  status) status "${2:-$TEMPLATE}" ;;
  fingerprint) fingerprint ;;
  stamp) [ "$#" -ge 3 ] || { echo "usage: template.sh stamp <db> <fingerprint> [commit]"; exit 2; }; stamp "$2" "$3" "${4:-unknown}" ;;
  build-candidate) [ "$#" -ge 2 ] || { echo "usage: template.sh build-candidate <name>"; exit 2; }; build_candidate "$2" ;;
  promote) [ "$#" -ge 2 ] || { echo "usage: template.sh promote <candidate> [active] --confirm"; exit 2; }; promote "$2" "${3:-$TEMPLATE}" "${4:-}" ;;
  *) echo "unknown action: $ACTION"; exit 2 ;;
esac
