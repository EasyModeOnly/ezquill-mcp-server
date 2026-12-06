#!/usr/bin/env bash
# Ships one connector build in ezmodo after its production deploy: promotes
# the build's release candidate to production, POST
# /api/v1/release-candidates/{id}/promote. Ported from ezquill's
# scripts/ci/promote.sh (ezquill task #488) for the `mcp` and `plugin`
# deliverables (ezquill T:1058); run by publish.yml's ship job, tested by
# __tests__/ci/ezmodo-promote.test.js.
#
#   EZMODO_API_KEY, EZMODO_API_URL, EZMODO_PROJECT_ID, DELIVERABLE, VERSION,
#   TARGET_ENV, COMMIT_SHA, RUN_URL, GITHUB_STEP_SUMMARY
#
# WHY THIS EXISTS. Reporting a production deployment records a deployment row
# and nothing else; ezmodo marks a candidate and its release shipped only when
# the candidate is PROMOTED to the last environment on the deliverable's route
# (ezmodo api/internal/core/releases/service.go Promote -> recordPromotion ->
# markShipped). Production is the last environment on both deliverables' routes, so this promotion is
# what ships the release. It does not complete tasks: the project's
# completeTasksOn is milestone_released, which Promote honours.
#
# WHICH CANDIDATE. The build's own, <version>+<12-char sha> from
# candidate-label.sh, the label the deployment report and the release gate
# also use. It is looked up by that label rather than taken from the report's
# output, so a failed report does not leave this with nothing to promote, and
# the lookup returns the candidate's status, which makes a re-run idempotent:
# a candidate already `shipped` is reported as such and not promoted twice.
#
# EVERY FAILURE IS RED, AND NOTHING IS ROLLED BACK. This runs after the deploy,
# so failing it blocks nothing; passing it quietly would leave a release that
# is live but never recorded as shipped, which is the bug this exists to fix.
# That is the opposite call from release-gate.sh, which fails OPEN because it
# runs before the deploy and an outage there would block a production fix.
#   - 409: a required gate is not met. Each blocking gate is named in the job
#     summary with how to waive it. Fix or waive it in ezmodo, then re-run.
#   - 403 from the API: the key lacks a scope (write:projects for promote).
#   - anything else (unreachable, 5xx, a WAF HTML page): re-run the failed job.
# A re-run of the failed job re-runs only this: the deploy stands.
set -u

summary="${GITHUB_STEP_SUMMARY:-/dev/null}"
api="${EZMODO_API_URL%/}"
rerun="The deploy stands and nothing was rolled back. Fix the cause, then use **Re-run failed jobs** on this run: only the promotion runs again."

# fail TITLE MESSAGE [DETAIL]: an ::error:: plus a summary section, exit 1.
fail() {
  echo "::error title=$1::$2"
  {
    echo "### $1"
    echo
    echo "$2"
    if [ -n "${3:-}" ]; then
      echo
      echo "$3"
    fi
    echo
    echo "$rerun"
  } >> "$summary"
  exit 1
}

# why_failed CODE FILE: a one-line reason from an error response.
why_failed() {
  local why
  why=$(jq -r '.error // empty' "$2" 2>/dev/null || true)
  if [ -z "$why" ] && grep -qi '<html' "$2" 2>/dev/null; then
    why='an HTML page, not the API: blocked at the load balancer (Cloud Armor)?'
  fi
  if [ "$1" = 000 ]; then
    why="${why:-ezmodo did not answer}"
  fi
  printf 'HTTP %s %s' "$1" "${why:-(no response)}"
}

if [ -z "${EZMODO_API_KEY:-}" ]; then
  fail "$DELIVERABLE was deployed but not shipped in ezmodo" \
    "The repository secret EZMODO_API_KEY is not set, so the release cannot be promoted to $TARGET_ENV."
fi
if [ -z "${VERSION:-}" ]; then
  fail "$DELIVERABLE was deployed but not shipped in ezmodo" \
    "No version for $DELIVERABLE, so there is no release to promote."
fi

# shellcheck source-path=SCRIPTDIR source=candidate-label.sh
. "$(dirname "${BASH_SOURCE[0]}")/candidate-label.sh"
if ! label=$(candidate_label "$VERSION" "$COMMIT_SHA" 2>&1); then
  fail "$DELIVERABLE $VERSION was deployed but not shipped in ezmodo" "$label, so the build's candidate cannot be named."
fi

response=$(mktemp)
trap 'rm -f "$response"' EXIT

# ── Find the candidate ───────────────────────────────────────────────────────
# `+` must be encoded: in a query string it reads as a space.
query=$(jq -rn --arg p "$EZMODO_PROJECT_ID" --arg d "$DELIVERABLE" --arg v "$VERSION" --arg c "$label" \
  '"projectId=\($p|@uri)&deliverable=\($d|@uri)&version=\($v|@uri)&candidate=\($c|@uri)"')
code=$(curl -sS -o "$response" -w '%{http_code}' --max-time 30 --retry 2 --retry-all-errors \
  -H "Authorization: Bearer $EZMODO_API_KEY" \
  "$api/v1/releases/candidates/lookup?$query") || code=000

case "$code" in
  200) ;;
  404)
    fail "$label was deployed but not shipped in ezmodo" \
      "ezmodo has no candidate $label of $DELIVERABLE $VERSION ($(why_failed "$code" "$response"))." \
      "The production report creates it when it is missing, so that report most likely failed too (it only warns): check its warning. Use Re-run failed jobs once ezmodo answers: it re-runs the report-production job, then this one."
    ;;
  *)
    fail "$label was deployed but not shipped in ezmodo" \
      "Could not look up candidate $label: $(why_failed "$code" "$response")."
    ;;
esac

id=$(jq -r '.id // empty' "$response" 2>/dev/null || true)
status=$(jq -r '.status // empty' "$response" 2>/dev/null || true)
if [ -z "$id" ]; then
  fail "$label was deployed but not shipped in ezmodo" "ezmodo's lookup of $label answered without a candidate id."
fi

case "$status" in
  shipped)
    echo "ezmodo: $DELIVERABLE $label ($id) is already shipped; nothing to promote."
    {
      echo "### $DELIVERABLE $label is shipped"
      echo
      echo "Candidate \`$id\` was already shipped in ezmodo (a re-run?), so it was not promoted again."
    } >> "$summary"
    exit 0
    ;;
  rejected)
    fail "$label is live in $TARGET_ENV but rejected in ezmodo" \
      "Candidate $id is rejected in ezmodo, which refuses to promote it." \
      "If the build should stand, set the candidate back to active in ezmodo and re-run. If it should not, deploy a replacement build."
    ;;
esac

# ── Promote it ───────────────────────────────────────────────────────────────
# Compact (-c), never pretty-printed: this route has no CI-payload envelope, so
# a multi-line body meets the WAF's CR/LF rule and an HTML 403.
notes="Deployed to $TARGET_ENV by GitHub Actions: $RUN_URL (commit $COMMIT_SHA)"
body=$(jq -nc --arg e "$TARGET_ENV" --arg n "$notes" \
  '{environment: $e, source: "github-actions", notes: $n}')

# Retries transient failures only (timeouts, 5xx). One that reached ezmodo and
# timed out on the way back can record a second promotion row for the same
# candidate, which is harmless: the candidate and release are already shipped.
code=$(curl -sS -o "$response" -w '%{http_code}' --max-time 60 --retry 2 \
  -X POST "$api/v1/release-candidates/$id/promote" \
  -H "Authorization: Bearer $EZMODO_API_KEY" -H 'Content-Type: application/json' \
  -d "$body") || code=000

case "$code" in
  200|201)
    verdict=$(jq -r '.promotion.verdict // .readiness.verdict // empty' "$response" 2>/dev/null || true)
    echo "ezmodo: shipped $DELIVERABLE $label to $TARGET_ENV (candidate $id${verdict:+, verdict $verdict})."
    {
      echo "### Shipped $DELIVERABLE $label"
      echo
      echo "Candidate \`$id\` was promoted to $TARGET_ENV in ezmodo, which marks it and the $DELIVERABLE $VERSION release shipped."
    } >> "$summary"
    exit 0
    ;;
  409)
    code_name=$(jq -r '.code // empty' "$response" 2>/dev/null || true)
    if [ "$code_name" != release_blocked ]; then
      fail "$label was deployed but not shipped in ezmodo" "Promotion refused: $(why_failed "$code" "$response")."
    fi
    next=$(jq -r '.details.nextAction // .readiness.nextAction // empty' "$response" 2>/dev/null || true)
    count=$(jq -r '(.blocking // []) | length' "$response" 2>/dev/null || echo 0)
    jq -r '(.blocking // [])[] | "\(.name // .type // "gate"): \(.reason // "not met")"' "$response" 2>/dev/null |
      while IFS= read -r gate; do
        echo "::error title=Blocking gate for $label::$gate"
      done
    {
      echo "### $label is live in $TARGET_ENV but ezmodo refused to ship it"
      echo
      echo "$count required gate(s) are not met:"
      echo
      jq -r '(.blocking // [])[] | "- **\(.name // .type // "gate")**: \(.reason // "not met")\(if .howToWaive then " _To waive: \(.howToWaive)_" else "" end)"' "$response" 2>/dev/null
      if [ -n "$next" ]; then
        echo
        echo "ezmodo says: $next"
      fi
      echo
      echo "The gate passed before the deploy, so something changed while it waited (or the gate could not be reached and failed open). Fix each gate, or waive it in ezmodo with a reason, then re-run."
      echo
      echo "$rerun"
    } >> "$summary"
    echo "::error title=$label was deployed but not shipped in ezmodo::$count required gate(s) block promoting it to $TARGET_ENV; the job summary names them. Fix or waive them in ezmodo, then re-run the failed job. Nothing was rolled back."
    exit 1
    ;;
  403)
    scope=$(jq -r '.requiredScope // empty' "$response" 2>/dev/null || true)
    if [ -n "$scope" ]; then
      fail "$label was deployed but not shipped in ezmodo" \
        "EZMODO_API_KEY lacks the '$scope' scope, which promoting a release candidate needs." \
        "Add '$scope' to the key in ezmodo (Settings → API keys), or replace the EZMODO_API_KEY repository secret with a key that has it."
    fi
    fail "$label was deployed but not shipped in ezmodo" "Promotion refused: $(why_failed "$code" "$response")."
    ;;
  *)
    fail "$label was deployed but not shipped in ezmodo" "Promotion failed: $(why_failed "$code" "$response")."
    ;;
esac
