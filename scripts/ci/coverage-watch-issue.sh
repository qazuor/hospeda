#!/usr/bin/env bash
#
# coverage-watch-issue.sh — opens OR updates ONE Hospeda Linear issue for the
# weekly coverage watch (HOS-2810, T-9.4; see scripts/ci/coverage-watch.ts).
#
# Call it only when coverage-watch.ts exited 1 (a regression). With a clean run
# there is nothing to tell Linear, so the workflow does not call it at all.
#
# Behaviour:
#   1. Resolves the team id from its key (HOS) through the API.
#   2. Looks for an OPEN issue (state not completed/canceled) in that team whose
#      title is exactly "$ISSUE_TITLE". The title is the marker: one regression
#      stream, one issue.
#   3. Found: adds the report as a comment. Not found: creates the issue with
#      the labels area-devops, source-agent and kind-needs-spec, resolved by
#      EXACT name. A missing label fails the script loudly; labels are never
#      created here (CLAUDE.md: never invent a label).
#
# Usage: coverage-watch-issue.sh <report-file>
#
# Environment:
#   LINEAR_API_KEY   required
#   LINEAR_API_URL   default https://api.linear.app/graphql (overridable for tests)
#   RUN_URL          optional link to the CI run that produced the report
#   TEAM_KEY         default HOS
#   ISSUE_TITLE      default "[coverage-watch] Coverage dropped on staging"
#   DRY_RUN          "1" resolves everything and writes nothing
#
# Exit 1 and a `::error::` naming what failed on any Linear problem.

set -euo pipefail

: "${LINEAR_API_KEY:?LINEAR_API_KEY is required}"
REPORT_FILE="${1:?Usage: coverage-watch-issue.sh <report-file>}"
LINEAR_API_URL="${LINEAR_API_URL:-https://api.linear.app/graphql}"
TEAM_KEY="${TEAM_KEY:-HOS}"
ISSUE_TITLE="${ISSUE_TITLE:-[coverage-watch] Coverage dropped on staging}"
DRY_RUN="${DRY_RUN:-0}"
RUN_URL="${RUN_URL:-}"
LABEL_NAMES=("area-devops" "source-agent" "kind-needs-spec")

if [ ! -s "$REPORT_FILE" ]; then
    echo "::error::Report file '$REPORT_FILE' is missing or empty; refusing to open an empty issue."
    exit 1
fi

gql() {
    # No --retry: the same helper sends mutations, and a retried mutation is
    # not idempotent (a second issue or comment).
    curl -sS --max-time 30 "$LINEAR_API_URL" \
        -H "Authorization: $LINEAR_API_KEY" \
        -H "Content-Type: application/json" \
        -d "$1"
}

# A degraded Linear API answers 5xx with an HTML body and curl -sS reports
# success; validate before jq so the error branches stay reachable.
is_ok_json() {
    printf '%s' "$1" | jq -e '(.errors // []) | length == 0' >/dev/null 2>&1
}

die() {
    echo "::error::$1"
    exit 1
}

# --- Report body -------------------------------------------------------------
BODY="$(cat "$REPORT_FILE")"
if [ -n "$RUN_URL" ]; then
    BODY="${BODY}"$'\n'"CI run: ${RUN_URL}"$'\n'
fi

# --- Team id -----------------------------------------------------------------
TEAM_RESPONSE="$(gql "$(jq -n --arg key "$TEAM_KEY" '{
  query: "query($key: String!) { teams(first: 1, filter: { key: { eq: $key } }) { nodes { id key } } }",
  variables: { key: $key }
}')" || true)"
if ! is_ok_json "$TEAM_RESPONSE"; then
    die "Could not resolve Linear team '$TEAM_KEY'. Response: $TEAM_RESPONSE"
fi
TEAM_ID="$(printf '%s' "$TEAM_RESPONSE" | jq -r --arg key "$TEAM_KEY" '[.data.teams.nodes[]? | select(.key == $key)][0].id // empty')"
[ -n "$TEAM_ID" ] || die "Linear has no team with key '$TEAM_KEY'. Response: $TEAM_RESPONSE"

# --- Existing open issue -----------------------------------------------------
FIND_RESPONSE="$(gql "$(jq -n --arg key "$TEAM_KEY" --arg title "$ISSUE_TITLE" '{
  query: "query($key: String!, $title: String!) { issues(first: 5, filter: { team: { key: { eq: $key } }, title: { eq: $title }, state: { type: { nin: [\"completed\", \"canceled\"] } } }) { nodes { id identifier title } } }",
  variables: { key: $key, title: $title }
}')" || true)"
if ! is_ok_json "$FIND_RESPONSE" ||
    ! printf '%s' "$FIND_RESPONSE" | jq -e '(.data.issues.nodes | type) == "array"' >/dev/null 2>&1; then
    die "Could not search Linear for '$ISSUE_TITLE'. Response: $FIND_RESPONSE"
fi
# jq re-checks the title: the marker must match exactly, never as a substring.
EXISTING="$(printf '%s' "$FIND_RESPONSE" | jq -c --arg title "$ISSUE_TITLE" '[.data.issues.nodes[] | select(.title == $title)][0] // empty')"

if [ -n "$EXISTING" ]; then
    ISSUE_UUID="$(printf '%s' "$EXISTING" | jq -r '.id')"
    ISSUE_ID="$(printf '%s' "$EXISTING" | jq -r '.identifier')"
    if [ "$DRY_RUN" = "1" ]; then
        echo "Would comment on open issue $ISSUE_ID."
        exit 0
    fi
    COMMENT_RESPONSE="$(gql "$(jq -n --arg issueId "$ISSUE_UUID" --arg body "$BODY" '{
      query: "mutation($issueId: String!, $body: String!) { commentCreate(input: { issueId: $issueId, body: $body }) { success } }",
      variables: { issueId: $issueId, body: $body }
    }')" || true)"
    if ! is_ok_json "$COMMENT_RESPONSE" || [ "$(printf '%s' "$COMMENT_RESPONSE" | jq -r '.data.commentCreate.success // false')" != "true" ]; then
        die "Could not comment on $ISSUE_ID. Response: $COMMENT_RESPONSE"
    fi
    echo "Commented on open issue $ISSUE_ID."
    exit 0
fi

# --- Labels, by exact name; never created -------------------------------------
LABEL_IDS="[]"
for NAME in "${LABEL_NAMES[@]}"; do
    LABEL_RESPONSE="$(gql "$(jq -n --arg name "$NAME" '{
      query: "query($name: String!) { issueLabels(first: 25, filter: { name: { eq: $name } }) { nodes { id name team { key } } } }",
      variables: { name: $name }
    }')" || true)"
    if ! is_ok_json "$LABEL_RESPONSE"; then
        die "Could not look up Linear label '$NAME'. Response: $LABEL_RESPONSE"
    fi
    # Workspace labels (team null) or labels of this team; exact name only.
    LABEL_ID="$(printf '%s' "$LABEL_RESPONSE" | jq -r --arg name "$NAME" --arg key "$TEAM_KEY" \
        '[.data.issueLabels.nodes[]? | select(.name == $name and (.team == null or .team.key == $key))][0].id // empty')"
    [ -n "$LABEL_ID" ] || die "Linear label '$NAME' does not exist for team '$TEAM_KEY'. Create it by hand; this script never creates labels."
    LABEL_IDS="$(printf '%s' "$LABEL_IDS" | jq -c --arg id "$LABEL_ID" '. + [$id]')"
done

if [ "$DRY_RUN" = "1" ]; then
    echo "Would create '$ISSUE_TITLE' in $TEAM_KEY with labels ${LABEL_NAMES[*]}."
    exit 0
fi

CREATE_RESPONSE="$(gql "$(jq -n --arg teamId "$TEAM_ID" --arg title "$ISSUE_TITLE" --arg description "$BODY" --argjson labelIds "$LABEL_IDS" '{
  query: "mutation($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { identifier url } } }",
  variables: { input: { teamId: $teamId, title: $title, description: $description, labelIds: $labelIds } }
}')" || true)"
if ! is_ok_json "$CREATE_RESPONSE" || [ "$(printf '%s' "$CREATE_RESPONSE" | jq -r '.data.issueCreate.success // false')" != "true" ]; then
    die "Could not create the coverage-watch issue. Response: $CREATE_RESPONSE"
fi
echo "Created $(printf '%s' "$CREATE_RESPONSE" | jq -r '.data.issueCreate.issue.identifier') ($(printf '%s' "$CREATE_RESPONSE" | jq -r '.data.issueCreate.issue.url'))."
