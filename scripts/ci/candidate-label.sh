#!/usr/bin/env bash
# The ezmodo release-candidate label of ONE build: <version>+<12-char sha>,
# e.g. 0.1.0+4473e4a1b2c3 (task #487, epic #42).
#
# Why a label per build. ezmodo keys a deployment report's candidate by LABEL
# within the (deliverable, version) release, never by commit: a report with no
# `candidate` attaches to the release's newest candidate whatever its commit,
# and only creates one when the release has none (ezmodo
# api/internal/core/releases/reports.go ReportDeployment, service.go
# LookupCandidate). So while the version stays put, every dev build after the
# first landed on the first build's candidate. Naming the candidate after the
# commit makes the first report of each build create its own.
#
# Why `+`. It is semver build metadata, so the label still reads as the
# version. ezmodo infers a candidate's kind from the label by substring
# (service.go inferKind: alpha, beta, rc, then any `-` is rc, else ga); a hex
# sha can never spell alpha, beta or rc, so the kind stays that of the version
# itself. `-dev.<sha>` would have made every build an "rc".
#
# Why 12 characters, not the 7 of the image tag. Labels are unique per release
# and a lookup by label wins over the commit, so two builds whose short shas
# collided would share a candidate again, silently. 7 hex characters collide
# at a fraction of a percent over a thousand builds of one version; 12 do not.
#
# Used by the deployment report (.github/actions/ezmodo-report-deployment) and
# the release gate (release-gate.sh), which must agree exactly: the gate checks
# the build ezmodo judged is the one this label names. Source it for
# `candidate_label`, or run it: `candidate-label.sh <version> <sha>`.

# candidate_label VERSION SHA: prints the label, or prints why not to stderr
# and returns 1 (a version carrying its own build metadata, or a sha that is
# not at least 12 hex characters — a label that names no particular commit
# would reintroduce the bug this exists to fix).
candidate_label() {
  local version="${1:-}" sha="${2:-}"
  if [ -z "$version" ]; then
    echo "no version" >&2
    return 1
  fi
  case "$version" in
    *+*)
      echo "version '$version' already has build metadata (+); cannot add the commit to it" >&2
      return 1
      ;;
  esac
  if ! [[ "$sha" =~ ^[0-9a-fA-F]{12,40}$ ]]; then
    echo "commit '$sha' is not a sha of at least 12 hex characters" >&2
    return 1
  fi
  sha="${sha,,}"
  printf '%s+%s\n' "$version" "${sha:0:12}"
}

# Run, not sourced: `return` is only legal in a sourced file (or a function).
# Comparing BASH_SOURCE with $0 is not enough: `bash -c '. file' file` has them
# equal while sourcing.
if ! (return 0 2>/dev/null); then
  candidate_label "$@"
fi
