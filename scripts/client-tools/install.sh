#!/usr/bin/env bash
# install.sh — wire the client tools into the user's fish shell, plus bash shims
# in ~/.local/bin (override with HOPS_BIN_DIR) so bash finds them too.
#
# Unlike scripts/server-tools (which compiles a standalone binary for the VPS),
# these run straight from source: bun executes TypeScript, so there is nothing
# to build and an edit is live on the next invocation.
#
# The shell functions point at a DEDICATED STAGING CHECKOUT, not at whatever
# clone you happen to run this from. A tool whose behaviour changes when you
# switch branches to look at something else is not a tool you can rely on —
# and on a branch predating client-tools it would vanish entirely.
#
#   --here   Point the functions at THIS checkout instead. For hacking on hops
#            itself, where running the staging copy defeats the purpose.
#   --strict-staging  Refuse the temporary fallback when staging has no
#            client-tools yet. Intended for automated/bootstrap installs.
#   --check  Validate the selected source without installing or writing fish
#            functions.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FISH_FUNCTIONS="$HOME/.config/fish/functions"
USE_HERE=0
STRICT_STAGING=0
CHECK_ONLY=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    --here) USE_HERE=1 ;;
    --strict-staging) STRICT_STAGING=1 ;;
    --check) CHECK_ONLY=1 ;;
    --help|-h)
      sed -n '2,15p' "$0"
      exit 0
      ;;
    *) echo "ERROR: opción desconocida: $1" >&2; exit 2 ;;
  esac
  shift
done

command -v bun >/dev/null 2>&1 || {
  echo "ERROR: bun no está en el PATH. Instalalo desde https://bun.sh"
  exit 1
}

# Resolve the main clone: git always lists it first. sed reads the whole list on
# purpose: a reader that quits early kills git with SIGPIPE once there are enough
# worktrees, and pipefail turns that into exit 141.
REPO_ROOT="$(cd "$HERE" && git rev-parse --show-toplevel)"
MAIN_REPO="$(git -C "$REPO_ROOT" worktree list --porcelain | sed -n '1s/^worktree //p')"
STAGING_CLONE="$(dirname "$MAIN_REPO")/hospeda-staging"

if [ "$USE_HERE" -eq 1 ]; then
  TOOLS="$HERE"
  echo "== modo --here: las funciones apuntan a este checkout =="
else
  if [ ! -e "$STAGING_CLONE/.git" ]; then
    echo "== creando el checkout de staging en $STAGING_CLONE =="
    git -C "$MAIN_REPO" fetch origin staging
    git -C "$MAIN_REPO" worktree add --force "$STAGING_CLONE" staging
  fi
  TOOLS="$STAGING_CLONE/scripts/client-tools"
  if [ ! -f "$TOOLS/package.json" ]; then
    if [ "$STRICT_STAGING" -eq 1 ]; then
      echo "ERROR: staging todavía no tiene scripts/client-tools; no uso un checkout alternativo." >&2
      exit 3
    fi
    echo "AVISO: staging todavía no tiene scripts/client-tools."
    echo "       Las funciones van a apuntar a este checkout hasta que se mergee."
    TOOLS="$HERE"
  fi
fi

PROJECT_ROOT="$(cd "$TOOLS/../.." 2>/dev/null && pwd)"
GENERIC_PREFIX="qz-"
PROJECT_PREFIX="hops-"
if [ -f "$PROJECT_ROOT/.qz/project.json" ] && command -v jq >/dev/null 2>&1; then
  GENERIC_PREFIX="$(jq -r '.commands.genericPrefix // "qz-"' "$PROJECT_ROOT/.qz/project.json")"
  PROJECT_PREFIX="$(jq -r '.commands.projectPrefix // "hops-"' "$PROJECT_ROOT/.qz/project.json")"
fi

if [ "$CHECK_ONLY" -eq 1 ]; then
  [ -f "$TOOLS/package.json" ] || {
    echo "ERROR: no encontré package.json en $TOOLS" >&2
    exit 3
  }
  source_branch="$(git -C "$TOOLS" branch --show-current 2>/dev/null || true)"
  source_commit="$(git -C "$TOOLS" rev-parse --short HEAD 2>/dev/null || true)"
  source_dirty="$(git -C "$TOOLS" status --porcelain --untracked-files=no 2>/dev/null | head -1 || true)"
  echo "OK: fuente client-tools=$TOOLS"
  echo "OK: fuente branch=${source_branch:-detached} commit=${source_commit:-unknown} status=$([ -n "$source_dirty" ] && echo dirty || echo clean)"
  echo "OK: modo check; no se instalaron dependencias ni se escribieron funciones de fish"
  exit 0
fi

echo "== instalando dependencias en $TOOLS =="
(cd "$TOOLS" && bun install --frozen-lockfile)

mkdir -p "$FISH_FUNCTIONS"

# One function per binary. Each is a thin passthrough: all the argument handling
# lives in the CLI, so these never need to change when a command gains a flag.
# `--local` as the first argument runs the copy in the current repo instead,
# which is what you want while developing hops itself.
write_function() {
  local name="$1" description="$2" binary_name="${3:-$1}"
  cat > "$FISH_FUNCTIONS/$name.fish" <<EOF
function $name --description '$description'
    # Generado por scripts/client-tools/install.sh — no editar a mano.
    if test "\$argv[1]" = "--local"
        set -l here (git rev-parse --show-toplevel 2>/dev/null)
        if test -n "\$here" -a -x "\$here/scripts/client-tools/bin/$binary_name"
            \$here/scripts/client-tools/bin/$binary_name \$argv[2..]
            return \$status
        end
        echo "hops: no encontré client-tools en el repo actual" >&2
        return 1
    end
    $TOOLS/bin/$binary_name \$argv
end
EOF
  echo "  $FISH_FUNCTIONS/$name.fish"
  write_shim "$name" "$binary_name"
}

# A fish function is invisible to bash: agents, subagents and scripts run their
# commands through bash and got `hops: command not found` (exit 127). So every
# command also gets an executable shim in $BIN_DIR, which bash finds on PATH.
# In fish the function still wins over the shim, so nothing changes there.
# A shim is written only where nothing exists or where an earlier run of this
# installer left one (it carries SHIM_MARKER): other tools ship their own
# executables there under the same prefixes, and those are never overwritten.
write_shim() {
  local name="$1" binary_name="$2" target="$BIN_DIR/$1"
  if [ -e "$target" ] && ! grep -qF "$SHIM_MARKER" "$target" 2>/dev/null; then
    echo "  OMITIDO $target: existe y no lo generó este installer"
    return 0
  fi
  cat > "$target" <<EOF
#!/usr/bin/env bash
# $SHIM_MARKER — no editar a mano.
if [ "\${1:-}" = "--local" ]; then
  here="\$(git rev-parse --show-toplevel 2>/dev/null || true)"
  if [ -n "\$here" ] && [ -x "\$here/scripts/client-tools/bin/$binary_name" ]; then
    shift
    exec "\$here/scripts/client-tools/bin/$binary_name" "\$@"
  fi
  echo "hops: no encontré client-tools en el repo actual" >&2
  exit 1
fi
exec "$TOOLS/bin/$binary_name" "\$@"
EOF
  chmod +x "$target"
  echo "  $target"
}

BIN_DIR="${HOPS_BIN_DIR:-$HOME/.local/bin}"
SHIM_MARKER="Generado por scripts/client-tools/install.sh (shim bash)"
mkdir -p "$BIN_DIR"
case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *) echo "AVISO: $BIN_DIR no está en el PATH; bash no va a encontrar los shims." ;;
esac

# When the standalone generic CLI (`qz` for the default prefix) is installed,
# its own `qz-*` executables are the ones to run, and the generic commands stay
# reachable as `hops <name>`. So no `qz-*` wrapper is written at all.
FISH_MARKER="Generado por scripts/client-tools/install.sh"
GENERIC_CLI=""
if command -v "${GENERIC_PREFIX%-}" >/dev/null 2>&1; then
  GENERIC_CLI="$(command -v "${GENERIC_PREFIX%-}")"
  echo "AVISO: $GENERIC_CLI está instalado; no escribo wrappers ${GENERIC_PREFIX}* (usá hops <comando>)."
fi

echo "== escribiendo funciones de fish y shims de bash =="
write_function hops 'Herramientas locales del monorepo (menu)'

# The command list comes from the registry itself. A second list kept by hand
# here is a list that goes stale the first time someone adds a command.
while IFS=$'\t' read -r name summary kind; do
  [ -n "$name" ] || continue
  # The standalone prefix is part of the project contract: qz-* is portable,
  # hops-* belongs to Hospeda. Both wrappers invoke the same registry entry.
  if [ "$kind" = "generic" ]; then
    if [ -n "$GENERIC_CLI" ]; then
      # The standalone CLI owns this prefix: a fish function of the same name
      # would shadow its executable in fish. Drop one an older run left behind.
      stale="$FISH_FUNCTIONS/${GENERIC_PREFIX}${name}.fish"
      if [ -f "$stale" ] && grep -qF "$FISH_MARKER" "$stale"; then
        rm "$stale"
        echo "  borrado $stale: ${GENERIC_PREFIX}* es de $GENERIC_CLI"
      fi
      continue
    fi
    write_function "${GENERIC_PREFIX}${name}" "$(printf '%s' "$summary" | tr -d "'")" "hops-$name"
  else
    write_function "${PROJECT_PREFIX}${name}" "$(printf '%s' "$summary" | tr -d "'")" "hops-$name"
  fi
done < <(bun "$TOOLS/src/index.ts" --commands)

echo
echo "== listo =="
echo "hops corre desde: $TOOLS"
echo
echo "Probá:  hops             (menú)"
echo "        hops --help      (lista de comandos)"
echo "        hops update      (traer lo último de staging)"
echo "        hops update --install-timer  (que se actualice solo cada hora)"
echo "        ${GENERIC_PREFIX}start-issue (comando portable, según el adapter)"
echo "        hops --local ... (correr la copia del repo donde estés parado)"
echo
echo "Las funciones se autocargan: no hace falta reiniciar la terminal."
