#!/usr/bin/env bash
# start-flake-hunt.sh: start a flake-hunt run on any ref (HOS-2803, HOS-2799 T-2.9).
#
# Usage:
#   scripts/ci/start-flake-hunt.sh [--dry-run] [--remote <name>] [--branch flake-hunt/<x>] \
#     <base-ref> package=<pkg> [task=test|test:integration] [files="<a b>"] \
#     [repeat=<1-50>] [retry=<n>] [shuffle=true|false] [with_postgres=true|false] \
#     [shard=N/M]
#
# <base-ref> is anything git can resolve to a commit: a branch (origin/staging), a SHA,
# a tag, or a PR head (refs/pull/<n>/head). A remote-tracking ref (<remote>/<branch>)
# and a refs/pull/... ref are always fetched first, so a stale local copy is never used;
# any other ref that is not known locally is fetched from <remote> (default origin).
# The resolved commit, its date and subject are printed before anything is pushed.
# A local-only base commit is pushed too, with its whole unpublished history.
#
# It creates a commit on top of <base-ref> that adds .github/flake-hunt.request.json,
# and pushes it to a new branch flake-hunt/<package>-<timestamp>. That push starts
# .github/workflows/flake-hunt.yml, which reads the request from the file. All of this
# happens in a temporary detached worktree, so the caller's working tree, index, HEAD
# and local branches are never touched, and no local branch is created.
#
# The commit skips git hooks (--no-verify) on purpose: the temporary worktree has no
# node_modules for lint-staged, and the commit only adds the request file to a
# throwaway branch that check-no-flake-hunt-request keeps off staging and main.
#
# Only the key names are checked here. The values (shard N/M, repeat limits, shard
# together with files, ...) are validated by the workflow's validate job, the same
# code path as a dispatch, so the two can never disagree.
#
# --dry-run prints the branch and the request file and does nothing else.
# Exit codes: 0 = pushed (or dry run); 1 = a git step failed; 2 = bad arguments.

set -euo pipefail

readonly REQUEST_FILE='.github/flake-hunt.request.json'
readonly WORKFLOW_FILE='.github/workflows/flake-hunt.yml'
readonly ALLOWED_KEYS=' package task files repeat retry shuffle with_postgres shard '

usage() {
  sed -n '3,9p' "$0" | sed 's/^# \{0,1\}//' >&2
  exit 2
}

die() {
  echo "start-flake-hunt: $1" >&2
  exit "${2:-1}"
}

dry_run=false
remote='origin'
branch=''
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) dry_run=true; shift ;;
    --remote) [ $# -ge 2 ] || usage; remote="$2"; shift 2 ;;
    --branch) [ $# -ge 2 ] || usage; branch="$2"; shift 2 ;;
    -h|--help) usage ;;
    --) shift; break ;;
    -*) die "unknown option $1" 2 ;;
    *) break ;;
  esac
done

[ $# -ge 1 ] || usage
base_ref="$1"
shift
case "$base_ref" in
  *=*) die "the first argument must be the base ref, got '$base_ref'" 2 ;;
  -*|'') die "invalid base ref '$base_ref'" 2 ;;
esac

# Collect key=value pairs; the JSON is built by node from argv, so no value is ever
# spliced into JSON or shell text here.
pairs=()
package=''
shard=''
seen=' '
for pair in "$@"; do
  case "$pair" in
    *=*) ;;
    *) die "expected key=value, got '$pair'" 2 ;;
  esac
  key="${pair%%=*}"
  value="${pair#*=}"
  case "$ALLOWED_KEYS" in
    *" $key "*) ;;
    *) die "unknown key '$key' (allowed:$ALLOWED_KEYS)" 2 ;;
  esac
  case "$seen" in
    *" $key "*) die "key '$key' given twice" 2 ;;
  esac
  seen="$seen$key "
  [ "$key" = 'package' ] && package="$value"
  [ "$key" = 'shard' ] && shard="$value"
  pairs+=("$pair")
done
[ -n "$package" ] || die 'package=<workspace name> is required' 2

if [ -z "$branch" ]; then
  slug=$(printf '%s' "$package${shard:+-shard-$shard}" | tr -c 'A-Za-z0-9._-' '-' | sed 's/^-*//; s/-*$//')
  branch="flake-hunt/${slug}-$(date -u +%Y%m%d-%H%M%S)"
fi
case "$branch" in
  flake-hunt/?*) ;;
  *) die "--branch must start with flake-hunt/ (only those branches start the workflow)" 2 ;;
esac
git check-ref-format "refs/heads/$branch" || die "invalid branch name '$branch'" 2

request=$(node -e '
  const out = {};
  for (const pair of process.argv.slice(1)) {
    const at = pair.indexOf("=");
    const key = pair.slice(0, at);
    const raw = pair.slice(at + 1);
    if (["repeat", "retry"].includes(key) && /^\d+$/.test(raw)) out[key] = Number(raw);
    else if (["shuffle", "with_postgres"].includes(key) && /^(true|false)$/.test(raw)) out[key] = raw === "true";
    else out[key] = raw;
  }
  process.stdout.write(`${JSON.stringify(out, null, 4)}\n`);
' "${pairs[@]}")

echo "branch:   $branch"
echo "base:     $base_ref"
echo "request:  $REQUEST_FILE"
printf '%s\n' "$request"

if [ "$dry_run" = true ]; then
  echo '(dry run: nothing created or pushed)'
  exit 0
fi

# Resolve the base commit. Remote-tracking and pull refs are refreshed first, so a
# hunt never runs on a stale local copy of origin/staging or of a PR head.
case "$base_ref" in
  "$remote"/*)
    git fetch --quiet "$remote" "${base_ref#"$remote"/}" \
      || die "cannot fetch '${base_ref#"$remote"/}' from $remote"
    ;;
esac
case "$base_ref" in
  refs/pull/*) sha='' ;;
  *) sha=$(git rev-parse --verify --quiet "${base_ref}^{commit}" || true) ;;
esac
if [ -z "$sha" ]; then
  git fetch --quiet "$remote" "$base_ref" || die "cannot resolve or fetch '$base_ref' from $remote"
  sha=$(git rev-parse --verify FETCH_HEAD^{commit})
fi
git cat-file -e "${sha}:${WORKFLOW_FILE}" 2>/dev/null \
  || die "$base_ref ($sha) has no $WORKFLOW_FILE, so a push would start nothing. Merge staging into that branch first."

echo "commit:   $(git log -1 --format='%h %cI %s' "$sha")"

tmp=$(mktemp -d "${TMPDIR:-/tmp}/flake-hunt.XXXXXX")
cleanup() {
  git worktree remove --force "$tmp" >/dev/null 2>&1 || true
  rm -rf "$tmp"
}
trap cleanup EXIT

git worktree add --quiet --detach "$tmp" "$sha"
mkdir -p "$tmp/$(dirname "$REQUEST_FILE")"
printf '%s\n' "$request" > "$tmp/$REQUEST_FILE"
git -C "$tmp" add -- "$REQUEST_FILE"
git -C "$tmp" commit --quiet --no-verify -m "ci(flake-hunt): request a hunt on $package"
git -C "$tmp" push --quiet "$remote" "HEAD:refs/heads/$branch"

echo "pushed $branch (base $sha)"
echo "watch:    gh run list --workflow flake-hunt.yml --branch $branch"
echo "clean up: git push $remote --delete $branch"
