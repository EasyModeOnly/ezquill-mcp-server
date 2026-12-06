#!/usr/bin/env bash
# POST one deployment report to ezmodo. Ported from ezquill's
# .github/actions/ezmodo-report-deployment/report.sh (ezquill epic #42) for the
# connector's `mcp` and `plugin` deliverables (ezquill T:1058); run by
# publish.yml, tested by __tests__/ci/ezmodo-report.test.js. Everything comes from the environment:
#
#   EZMODO_API_KEY, EZMODO_API_URL, EZMODO_PROJECT_ID, DELIVERABLE, VERSION,
#   TARGET_ENV, STATUS, COMMIT_SHA, RUN_URL, GITHUB_OUTPUT
#
# THE CANDIDATE IS NAMED, PER BUILD (task #487): `candidate` is
# <version>+<12-char sha>, from scripts/ci/candidate-label.sh. ezmodo keys a
# report's candidate by that label within the release, not by commit, so
# without it every build of an unchanged version attached to the first one's
# candidate. The first report of a label creates the candidate; later ones
# (production, a re-run) find it. The same label is what release-gate.sh
# checks the gate judged.
#
# Writes the candidate's id to GITHUB_OUTPUT as `candidate_id` (empty when the
# report failed), so suite uploads can name the build exactly: an upload that
# binds by commit alone takes the NEWEST candidate in the project at that
# commit, which is the other deliverable's when api and web build one commit.
#
# ALWAYS EXITS 0. A deploy that already happened must never turn red because
# ezmodo could not be told about it, so every failure is a ::warning:: and an
# absent key or version is a ::notice::.
set -u

if [ -z "${EZMODO_API_KEY:-}" ]; then
  echo "::notice title=ezmodo deployment not reported::Add the repository secret EZMODO_API_KEY (write:releases, write:projects) to report $DELIVERABLE deployments to ezmodo."
  exit 0
fi
if [ -z "${VERSION:-}" ]; then
  echo "::notice title=ezmodo deployment not reported::No version for $DELIVERABLE in $TARGET_ENV (nothing was deployed, or the deployed revision could not be read), so nothing was reported."
  exit 0
fi

# Beside this file.
label_lib="$(dirname "${BASH_SOURCE[0]}")/candidate-label.sh"
if [ ! -r "$label_lib" ]; then
  echo "::warning title=ezmodo deployment not reported::$label_lib is missing (is scripts/ci in the checkout?), so the build's candidate cannot be named. Nothing was reported."
  exit 0
fi
# shellcheck source-path=SCRIPTDIR source=candidate-label.sh
. "$label_lib"
if ! candidate=$(candidate_label "$VERSION" "$COMMIT_SHA" 2>&1); then
  echo "::warning title=ezmodo deployment not reported::$DELIVERABLE $VERSION -> $TARGET_ENV: $candidate. Reported without a candidate it would attach to whichever build of $VERSION came first, so nothing was reported."
  exit 0
fi

# Compact (-c), never pretty-printed: ezmodo's Cloud Armor protocol-attack rule
# reads a multi-line body as an argument name containing CR/LF and answers an
# HTML 403 before the API sees it. ezmodo's own reports all failed that way
# until its #3118.
body=$(jq -nc --arg p "$EZMODO_PROJECT_ID" --arg d "$DELIVERABLE" --arg v "$VERSION" \
  --arg c "$candidate" --arg e "$TARGET_ENV" --arg st "$STATUS" --arg s "$COMMIT_SHA" --arg u "$RUN_URL" \
  '{projectId: $p, deliverable: $d, version: $v, candidate: $c, environment: $e, status: $st, commitSha: $s, url: $u, source: "github-actions"}')

response=$(mktemp)
code=$(curl -sS -o "$response" -w '%{http_code}' --max-time 30 --retry 2 --retry-all-errors \
  -X POST "${EZMODO_API_URL%/}/v1/releases/deployments" \
  -H "Authorization: Bearer $EZMODO_API_KEY" -H 'Content-Type: application/json' \
  -d "$body") || code=000

case "$code" in
  2??)
    warning=$(jq -r '.warning // empty' "$response" 2>/dev/null || true)
    if [ -n "$warning" ]; then
      echo "::warning title=ezmodo deployment report::$warning"
    fi
    candidate_id=$(jq -r '.deployment.candidateId // empty' "$response" 2>/dev/null || true)
    bound=$(jq -r '.deployment.versionLabel // empty' "$response" 2>/dev/null || true)
    if [ -n "$bound" ] && [ "$bound" != "$candidate" ]; then
      echo "::warning title=ezmodo deployment report::Reported as candidate $candidate, but ezmodo bound it to $bound."
    fi
    if [ -z "$candidate_id" ]; then
      echo "::warning title=ezmodo deployment report::ezmodo did not say which candidate it bound $candidate to; suite uploads for this build will bind by commit."
    fi
    echo "candidate_id=$candidate_id" >> "${GITHUB_OUTPUT:-/dev/null}"
    echo "Reported $DELIVERABLE $VERSION -> $TARGET_ENV ($STATUS) as candidate $candidate ${candidate_id:+($candidate_id) }to ezmodo."
    ;;
  *)
    why=$(jq -r '.error // empty' "$response" 2>/dev/null || true)
    if [ -z "$why" ] && grep -qi '<html' "$response" 2>/dev/null; then
      why='an HTML page, not the API: blocked at the load balancer (Cloud Armor)?'
    fi
    # 403 from the API itself, rather than an HTML page, is most likely a key
    # without write:releases.
    echo "::warning title=ezmodo deployment not reported::HTTP $code ${why:-(no response)} for $DELIVERABLE $VERSION -> $TARGET_ENV."
    ;;
esac
rm -f "$response"
exit 0
