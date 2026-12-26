#!/usr/bin/env bash
# shellcheck disable=SC2154 # ROOT, MODE, TEMPLATE, DEVDB and DBUSER come from wt-db.sh.
# wt-db-create.sh — create a worktree DB that matches the checkout (HOS-3240).
# A library: sourced by wt-db.sh, whose variables and helpers it uses.

# db_template_fingerprint <dbname> — fingerprint in the manifest that travelled
# inside a clone. Read from the clone and not from the template, which another
# session may have promoted in between. Empty when there is no manifest.
db_template_fingerprint() {
  pg psql -U "$DBUSER" -d "$1" -tAc \
    "SELECT fingerprint FROM hospeda_tooling.template_manifest WHERE id=true" 2>/dev/null \
    | tr -d '[:space:]' || true
}

# db_diff_migrations <dbname> — compare the applied migrations with the checkout's
# journal. Sets MIGRATIONS_MISSING (in the checkout, not applied) and
# MIGRATIONS_UNKNOWN (applied, not in the checkout). drizzle-kit decides what is
# pending by timestamp alone, so a successful db:migrate does not prove a match.
db_diff_migrations() {
  local name="$1" journal="$ROOT/packages/db/src/migrations/meta/_journal.json" applied wanted
  applied="$(pg psql -U "$DBUSER" -d "$name" -tAc "SELECT created_at FROM drizzle.__drizzle_migrations")" \
    || { echo "ERROR: cannot read the applied migrations of '$name'"; exit 1; }
  wanted="$(jq -r '.entries[].when' "$journal")" && [ -n "$wanted" ] \
    || { echo "ERROR: cannot read the migration journal: $journal"; exit 1; }
  applied="$(printf '%s\n' "$applied" | tr -d ' \r' | sed '/^$/d' | sort -u)"
  wanted="$(printf '%s\n' "$wanted" | sort -u)"
  MIGRATIONS_MISSING="$(comm -13 <(printf '%s\n' "$applied") <(printf '%s\n' "$wanted") | grep -c . || true)"
  MIGRATIONS_UNKNOWN="$(comm -23 <(printf '%s\n' "$applied") <(printf '%s\n' "$wanted") | grep -c . || true)"
}

# assert_migrations_match <dbname> — abort unless the DB and the checkout agree.
assert_migrations_match() {
  db_diff_migrations "$1"
  [ "$MIGRATIONS_MISSING" -eq 0 ] && [ "$MIGRATIONS_UNKNOWN" -eq 0 ] && return 0
  echo "ERROR: '$1' does not match this checkout ($MIGRATIONS_MISSING missing, $MIGRATIONS_UNKNOWN unknown migrations)"
  exit 1
}

# discard_new_db <dbname> — drop a DB that is not in use yet. Refuses anything
# except the DB this run created or the one an earlier run left unfinished.
NEW_DB=""
discard_new_db() {
  local name="$1"
  if [ -z "$name" ] || [ "$name" != "$NEW_DB" ] || [ "$name" = "$TEMPLATE" ] || [ "$name" = "$DEVDB" ]; then
    echo "ERROR: refusing to drop '$name' — this run did not create it"; exit 1
  fi
  pg dropdb -U "$DBUSER" "$name" 2>&1 || { echo "ERROR: cannot drop '$name'"; exit 1; }
}

# create_empty_db <dbname>
create_empty_db() {
  pg createdb -U "$DBUSER" "$1" 2>&1 || { echo "ERROR: createdb failed for '$1'"; exit 1; }
}

# create_worktree_db <dbname> — create the DB and leave it matching the checkout,
# or exit non-zero. The state is only marked as finished at the very end, so an
# interrupted or failed run is started over by the next one.
create_worktree_db() {
  local name="$1" clone_fp checkout_fp rebuild=""
  # A fingerprint left by a previous DB must not vouch for this one.
  state_set_schema_fingerprint ""
  if [ "$MODE" = "template" ] && [ -n "$TEMPLATE" ] && ! db_exists "$TEMPLATE"; then
    echo "  WARN: template '$TEMPLATE' does not exist — building '$name' from empty (this takes longer)"
    create_empty_db "$name"
  else
    do_create_db "$name"
  fi
  # Only after createdb succeeded: a failed createdb can mean the DB already
  # existed, and that one must never become discardable.
  NEW_DB="$name"
  state_set_heal_pending "$name"
  state_set_db "$name"
  set_conn "$name"
  echo "  DB created: $name"

  if ! db_has_users_table "$name"; then
    do_full_provision "$name"
    assert_migrations_match "$name"
  else
    clone_fp="$(db_template_fingerprint "$name")"
    checkout_fp="$(wt_template_fingerprint "$ROOT")"
    if [ -n "$checkout_fp" ] && [ "$clone_fp" = "$checkout_fp" ]; then
      echo "  template is current — using the clone as is"
    else
      echo "  template is stale for this checkout — bringing '$name' up to date"
      if [ "$(db_migration_journal_state "$name")" != "populated" ]; then
        rebuild="it has no migration journal"
      else
        db_diff_migrations "$name"
        [ "$MIGRATIONS_UNKNOWN" -eq 0 ] \
          || rebuild="it has $MIGRATIONS_UNKNOWN migration(s) this checkout does not know"
      fi
      if [ -z "$rebuild" ]; then
        # A failure here may be permanent for this template: all schema migrations
        # run before any data-migration, so a backfill can find its source column
        # already dropped. Retrying the same clone would fail forever.
        if ! wt_db_apply_pending "$ROOT" "$(runtime_conn "$name")"; then
          rebuild="$WT_FAILED_STEP failed on it (see the output above)"
        else
          db_diff_migrations "$name"
          [ "$MIGRATIONS_MISSING" -eq 0 ] \
            || rebuild="db:migrate skipped $MIGRATIONS_MISSING migration(s) older than the last applied one"
        fi
      fi
      if [ -n "$rebuild" ]; then
        echo "  WARN: the template cannot be upgraded to this checkout: $rebuild"
        echo "        building '$name' from empty instead (this takes longer)"
        discard_new_db "$name"
        create_empty_db "$name"
        do_full_provision "$name"
        assert_migrations_match "$name"
      fi
    fi
  fi
  state_set_schema_fingerprint "$(wt_schema_fingerprint "$ROOT")"
  state_set_heal_pending ""
}
