#!/usr/bin/env bash
# wt-config.sh — resolve repo root + load the qz adapter (legacy fallback).
# Source it as a lib:  source wt-config.sh; ROOT=$(wt_root); wt_cfg '.baseBranch'
# Or run standalone:   wt-config.sh   (prints + validates; exit 2 if no config)

wt_root() { git rev-parse --show-toplevel 2>/dev/null; }
wt_config_path() { echo "$(wt_root)/.claude/project.config.json"; }
wt_have_config() { [ -f "$(wt_config_path)" ]; }
wt_qz_config_path() { echo "$(wt_root)/.qz/project.json"; }
wt_have_qz_config() { [ -f "$(wt_qz_config_path)" ]; }
wt_qz_cfg() { # $1 = jq filter; empty when no declarative adapter exists
  local cfg; cfg="$(wt_qz_config_path)"
  [ -f "$cfg" ] || return 0
  jq -r "$1 // empty" "$cfg"
}

wt_cfg() { # $1 = jq filter
  local cfg; cfg="$(wt_config_path)"
  [ -f "$cfg" ] || { echo "NO_CONFIG" >&2; return 1; }
  jq -r "$1 // empty" "$cfg"
}

# Declarative branch base, with the legacy config as a compatibility fallback.
# Keeping this in one helper prevents teardown/refresh code from silently
# diverging from wt-create's branch selection.
wt_base_branch() {
  local branch
  branch="$(wt_qz_cfg '.branches.base')"
  [ -n "$branch" ] || branch="$(wt_cfg '.baseBranch')"
  printf '%s' "$branch"
}

# wt_main_root — path of the MAIN clone, also when run from a linked worktree.
wt_main_root() {
  local common
  common="$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null)" || return 1
  dirname "$common"
}

# wt_build_cmd <root> — command that builds the shared packages. The seed and its
# data-migrations import the compiled packages. Empty when none is declared.
wt_build_cmd() {
  local root="$1" cmd legacy="$1/.claude/project.config.json"
  cmd="$(jq -r '.worktree.build // empty' "$root/.qz/project.json" 2>/dev/null || true)"
  if [ -z "$cmd" ] && [ -f "$legacy" ]; then
    cmd="$(jq -r '.setup.build // "pnpm exec turbo run build --filter=\"./packages/*\""' "$legacy")"
  fi
  printf '%s' "$cmd"
}

# --- database build steps (shared by wt-db.sh and template.sh) ---
# Every helper takes the repo root and the target connection string, returns
# non-zero on failure and leaves the failed step's name in WT_FAILED_STEP.
WT_FAILED_STEP=""

# wt_db_step <label> <root> <conn> <command...> — run one step against <conn>.
# Cloudinary credentials are blanked for every step: without them the seed keeps
# the source URLs, so preparing a local DB can never mutate the remote service.
wt_db_step() {
  local label="$1" root="$2" conn="$3"
  shift 3
  echo "  -> $label"
  (
    cd "$root" && HOSPEDA_CLOUDINARY_CLOUD_NAME='' HOSPEDA_CLOUDINARY_API_KEY='' \
      HOSPEDA_CLOUDINARY_API_SECRET='' HOSPEDA_DATABASE_URL="$conn" "$@"
  ) && return 0
  # shellcheck disable=SC2034 # read by the scripts that source this file
  WT_FAILED_STEP="$label"
  return 1
}

# wt_db_build_from_empty <root> <conn> — full chain for an EMPTY database. It
# calls the seed CLI directly because the root db:seed alias adds --reset, which
# also triggers the Cloudinary cleanup and is pointless on an empty DB. The
# baseline already reflects the historical data-migrations, hence the stamp.
wt_db_build_from_empty() {
  local root="$1" conn="$2"
  wt_db_step "db:migrate" "$root" "$conn" pnpm db:migrate &&
    wt_db_step "db:apply-extras" "$root" "$conn" pnpm db:apply-extras &&
    wt_db_step "seed" "$root" "$conn" pnpm --filter @repo/seed seed --required --example --poi-catalog &&
    wt_db_step "seed --data-migrate --baseline-stamp" "$root" "$conn" \
      pnpm --filter @repo/seed seed --data-migrate --baseline-stamp
}

# wt_db_apply_pending <root> <conn> — bring an already seeded DB up to date, in
# the order staging and production use. NEVER --baseline-stamp here: it would
# record data-migrations whose content the DB does not have.
wt_db_apply_pending() {
  local root="$1" conn="$2"
  wt_db_step "db:migrate" "$root" "$conn" pnpm db:migrate &&
    wt_db_step "db:apply-extras" "$root" "$conn" pnpm db:apply-extras &&
    wt_db_step "seed --data-migrate" "$root" "$conn" pnpm --filter @repo/seed seed --data-migrate
}

# --- worktree state file (gitignored, per worktree) ---
# Generic adapters keep runtime state under .qz. Hospeda's legacy checkout keeps
# the old .claude location until its migration is complete.
wt_state_dir() {
  local root; root="$(wt_root)"
  # Keep an existing legacy state authoritative during the transition. New
  # declarative worktrees (which have no legacy state) start under .qz.
  if [ -f "$root/.claude/worktree-state.local.json" ] &&
     [ ! -f "$root/.qz/worktree-state.local.json" ]; then
    echo "$root/.claude"
  elif wt_have_qz_config; then
    echo "$root/.qz"
  else
    echo "$root/.claude"
  fi
}
wt_state_path() { echo "$(wt_state_dir)/worktree-state.local.json"; }
wt_state_ensure() {
  local f; f="$(wt_state_path)"
  [ -f "$f" ] || { mkdir -p "$(dirname "$f")"; echo '{"branch":null,"createdAt":null,"servers":[],"db":null}' > "$f"; }
}
wt_state_apply() { # $1 = jq program transforming the doc (current doc is .)
  local f tmp; f="$(wt_state_path)"; wt_state_ensure
  tmp="$(mktemp)"; jq "$1" "$f" > "$tmp" && mv "$tmp" "$f"
}
wt_state_get() { local f; f="$(wt_state_path)"; [ -f "$f" ] && jq -r "${1} // empty" "$f" 2>/dev/null; }

# --- schema staleness fingerprint (HOS-68) ---
# A content fingerprint over the files that determine what a DB schema-heal
# (drizzle migrations + apply-extras) needs to do, driven by the project-configured
# .db.schemaFingerprintPaths (repo-relative paths, empty/absent = feature off).
# Covers new tables, new columns, and new "extras" objects (trigger/matview/
# constraint) with a single cheap local hash — no Postgres round-trip.

# wt_schema_fingerprint <base_dir> — fingerprint of the configured paths as they
# exist on disk under <base_dir> (a live worktree checkout, or a materialized
# ref — see wt_schema_fingerprint_ref). Echoes empty string if the config key
# is unset or none of the configured paths exist under <base_dir>.
wt_schema_fingerprint() {
  local base="$1" cfg paths existing=()
  cfg="$(wt_config_path)"
  [ -f "$cfg" ] || return 0
  mapfile -t paths < <(wt_qz_cfg '.database.schemaFingerprintPaths[]?')
  [ "${#paths[@]}" -eq 0 ] && mapfile -t paths < <(jq -r '.db.schemaFingerprintPaths[]? // empty' "$cfg" 2>/dev/null)
  [ "${#paths[@]}" -eq 0 ] && return 0
  local p
  for p in "${paths[@]}"; do
    [ -e "$base/$p" ] && existing+=("$base/$p")
  done
  [ "${#existing[@]}" -eq 0 ] && return 0
  find "${existing[@]}" -type f \( -name '*.sql' -o -name '*.ts' \) -print0 2>/dev/null \
    | xargs -0 sha256sum 2>/dev/null \
    | sed "s|${base}/||" \
    | sort \
    | sha256sum \
    | cut -d' ' -f1
}

# wt_pick_start_ref <root> <base> — print the ref a new worktree is cut from.
# The local <base> wins only when it CONTAINS origin/<base>: that is the one case
# that justifies it (reviewed local commits not pushed yet). A local branch that
# is behind or diverged is stale — a checkout nobody pulls (the `hops` one sat
# 6488 commits behind) — and cutting from it would silently base new work on
# month-old code, so origin/<base> wins and a warning names the gap.
# Returns 1 when neither ref exists.
wt_pick_start_ref() {
  local root="$1" base="$2" has_local=0 has_origin=0 behind
  git -C "$root" show-ref --verify --quiet "refs/heads/$base" && has_local=1
  git -C "$root" show-ref --verify --quiet "refs/remotes/origin/$base" && has_origin=1
  if [ "$has_local" = 1 ] && [ "$has_origin" = 1 ]; then
    if git -C "$root" merge-base --is-ancestor "origin/$base" "$base"; then
      printf '%s\n' "$base"
    else
      behind="$(git -C "$root" rev-list --count "$base..origin/$base" 2>/dev/null || echo '?')"
      echo "WARN: local '$base' is $behind commit(s) behind origin/$base (or diverged); cutting from origin/$base" >&2
      printf '%s\n' "origin/$base"
    fi
  elif [ "$has_local" = 1 ]; then
    printf '%s\n' "$base"
  elif [ "$has_origin" = 1 ]; then
    printf '%s\n' "origin/$base"
  else
    return 1
  fi
}

# wt_paths_existing_at_ref <ref> <path>... — print only the paths that exist at
# <ref>. `git archive <ref> -- <missing>` exits 128 and emits an empty tar, which
# would silently zero the whole fingerprint when a listed path is deleted.
wt_paths_existing_at_ref() {
  local ref="$1" root p
  shift
  root="$(wt_root)"
  for p in "$@"; do
    git -C "$root" cat-file -e "$ref:$p" 2>/dev/null && printf '%s\n' "$p"
  done
  return 0
}

# wt_schema_fingerprint_ref <git-ref> — same fingerprint, but computed against a
# git ref instead of a live worktree (used to check "is the shared template
# stale vs origin/<baseBranch>" before a worktree for that ref even exists).
# Materializes only the configured paths via `git archive`, no full checkout.
wt_schema_fingerprint_ref() {
  local ref="$1" root cfg paths tmp fp
  root="$(wt_root)"
  cfg="$(wt_config_path)"
  [ -f "$cfg" ] || return 0
  mapfile -t paths < <(wt_qz_cfg '.database.schemaFingerprintPaths[]?')
  [ "${#paths[@]}" -eq 0 ] && mapfile -t paths < <(jq -r '.db.schemaFingerprintPaths[]? // empty' "$cfg" 2>/dev/null)
  [ "${#paths[@]}" -eq 0 ] && return 0
  mapfile -t paths < <(wt_paths_existing_at_ref "$ref" "${paths[@]}")
  [ "${#paths[@]}" -eq 0 ] && return 0
  tmp="$(mktemp -d)"
  git -C "$root" archive "$ref" -- "${paths[@]}" 2>/dev/null | tar -x -C "$tmp" 2>/dev/null
  fp="$(wt_schema_fingerprint "$tmp")"
  rm -rf "$tmp"
  printf '%s' "$fp"
}

# wt_template_fingerprint <base_dir> — schema plus seed/config inputs that define
# a reproducible golden template. Kept separate from the schema-only fingerprint
# because changing example data must also invalidate the template.
wt_template_fingerprint() {
  local base="$1" cfg paths existing=()
  cfg="$(wt_config_path)"
  [ -f "$cfg" ] || return 0
  mapfile -t paths < <(wt_qz_cfg '.database.templateFingerprintPaths[]?')
  [ "${#paths[@]}" -eq 0 ] && mapfile -t paths < <(jq -r '.db.templateFingerprintPaths[]? // empty' "$cfg" 2>/dev/null)
  [ "${#paths[@]}" -eq 0 ] && { wt_schema_fingerprint "$base"; return; }
  local p
  for p in "${paths[@]}"; do [ -e "$base/$p" ] && existing+=("$base/$p"); done
  [ "${#existing[@]}" -eq 0 ] && return 0
  find "${existing[@]}" -type f \( -name '*.sql' -o -name '*.ts' -o -name '*.json' \) -print0 2>/dev/null \
    | xargs -0 sha256sum 2>/dev/null | sed "s|${base}/||" | sort | sha256sum | cut -d' ' -f1
}

wt_template_fingerprint_ref() {
  local ref="$1" root cfg cfg_rel ref_cfg paths tmp fp
  root="$(wt_root)"
  # qz is the authoritative project contract when present. The legacy
  # .claude config can still exist for compatibility, but must not determine
  # fingerprints for a project that has migrated to .qz/project.json.
  if [ -f "$root/.qz/project.json" ]; then
    cfg="$root/.qz/project.json"
  else
    cfg="$(wt_config_path)"
  fi
  [ -f "$cfg" ] || return 0
  cfg_rel="${cfg#"$root"/}"
  ref_cfg="$(git -C "$root" show "$ref:$cfg_rel" 2>/dev/null || true)"
  mapfile -t paths < <(printf '%s' "$ref_cfg" | jq -r '.database.templateFingerprintPaths[]? // empty' 2>/dev/null)
  [ "${#paths[@]}" -eq 0 ] && mapfile -t paths < <(printf '%s' "$ref_cfg" | jq -r '.db.templateFingerprintPaths[]? // empty' 2>/dev/null)
  [ "${#paths[@]}" -eq 0 ] && { wt_schema_fingerprint_ref "$ref"; return; }
  mapfile -t paths < <(wt_paths_existing_at_ref "$ref" "${paths[@]}")
  [ "${#paths[@]}" -eq 0 ] && return 0
  tmp="$(mktemp -d)"
  git -C "$root" archive "$ref" -- "${paths[@]}" 2>/dev/null | tar -x -C "$tmp" 2>/dev/null
  fp="$(wt_template_fingerprint "$tmp")"
  rm -rf "$tmp"
  printf '%s' "$fp"
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  root="$(wt_root)" || { echo "Not in a git repo"; exit 1; }
  [ -z "$root" ] && { echo "Not in a git repo"; exit 1; }
  echo "Repo root: $root"
  cfg="$(wt_config_path)"
  qz_cfg="$(wt_qz_config_path)"
  if [ -f "$cfg" ] || [ -f "$qz_cfg" ]; then
    [ -f "$cfg" ] && config_for_validation="$cfg" || config_for_validation="$qz_cfg"
    echo "Config:     $config_for_validation"
    if jq empty "$config_for_validation" 2>/dev/null; then echo "Valid JSON: yes"; else echo "Valid JSON: NO"; exit 1; fi
    base_branch="$(wt_base_branch)"
    [ -n "$base_branch" ] || base_branch="?"
    echo "baseBranch: $base_branch"
    if [ -f "$qz_cfg" ]; then
      protected="$(wt_qz_cfg '(.branches.protected // []) | join(", ")')"
    else
      protected="$(jq -r '(.protectedBranches // []) | join(", ")' "$cfg")"
    fi
    echo "protected:  $protected"
    server_names="$(wt_qz_cfg '[.servers[]?.id] | join(", ")')"
    [ -n "$server_names" ] || server_names="$(jq -r '[.servers[]?.name] | join(", ")' "$cfg")"
    echo "servers:    $server_names"
    db_strategy="$(wt_qz_cfg '.database.strategy')"
    [ -n "$db_strategy" ] || db_strategy="(legacy)"
    echo "db.strategy: $db_strategy"
    db_mode="none"
    [ -f "$cfg" ] && db_mode="$(jq -r '.db.mode // "none"' "$cfg")"
    echo "db.mode:    $db_mode"
  else
    echo "Config:     MISSING ($cfg)"
    echo "→ infer from package.json + apps/*, show to user, then write it."
    exit 2
  fi
fi
