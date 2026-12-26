#!/usr/bin/env bash
# uninstall.sh — remove the fish functions and bash shims written by install.sh.
# Leaves the source tree alone: it is versioned with the repo.
set -euo pipefail

if [ "${1:-}" = "--help" ] || [ "${1:-}" = "-h" ]; then
  echo "Uso: scripts/client-tools/uninstall.sh"
  echo "Elimina únicamente wrappers fish generados por client-tools."
  exit 0
fi

FISH_FUNCTIONS="$HOME/.config/fish/functions"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$HERE/../.." && pwd)"
GENERIC_PREFIX="qz-"
PROJECT_PREFIX="hops-"
if [ -f "$PROJECT_ROOT/.qz/project.json" ] && command -v jq >/dev/null 2>&1; then
  GENERIC_PREFIX="$(jq -r '.commands.genericPrefix // "qz-"' "$PROJECT_ROOT/.qz/project.json")"
  PROJECT_PREFIX="$(jq -r '.commands.projectPrefix // "hops-"' "$PROJECT_ROOT/.qz/project.json")"
fi

BIN_DIR="${HOPS_BIN_DIR:-$HOME/.local/bin}"
SHIM_MARKER="Generado por scripts/client-tools/install.sh (shim bash)"

# Removes the fish function and, only when install.sh wrote it (it carries
# SHIM_MARKER), the bash shim of the same name. Another tool's executable with
# that name is left alone.
remove_function() {
  local name="$1" target="$FISH_FUNCTIONS/$1.fish" shim="$BIN_DIR/$1"
  if [ -f "$target" ]; then
    rm "$target"
    echo "borrado: $target"
  fi
  if [ -f "$shim" ] && grep -qF "$SHIM_MARKER" "$shim" 2>/dev/null; then
    rm "$shim"
    echo "borrado: $shim"
  fi
}

if [ -f "${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/hospeda-update.timer" ]; then
  bun "$HERE/src/index.ts" update --remove-timer ||
    echo "AVISO: no pude sacar el timer de actualización." >&2
fi

remove_function hops
while IFS=$'\t' read -r name _summary kind; do
  [ -n "$name" ] || continue
  if [ "$kind" = "generic" ]; then
    remove_function "${GENERIC_PREFIX}${name}"
  else
    remove_function "${PROJECT_PREFIX}${name}"
  fi
  # Clean wrappers produced by older installers without touching unrelated
  # fish functions; this can be removed after the compatibility window.
  remove_function "hops-${name}"
done < <(bun "$HERE/src/index.ts" --commands)

echo "listo."
