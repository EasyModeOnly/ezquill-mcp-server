// node --test __tests__/ci/candidate-label.test.js
//
// The candidate label of one build (task #487). The deployment report and the
// release gate both derive it from here and must agree exactly, and it must
// never name a build ambiguously: a label that two commits share puts them on
// one candidate again, which is the bug it exists to fix.
import { test } from "node:test"
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"

const SCRIPT = fileURLToPath(new URL("../../scripts/ci/candidate-label.sh", import.meta.url))
const SHA = "4473e4a1b2c3d4e5f60718293a4b5c6d7e8f9012"

function label(...args) {
  const r = spawnSync("bash", [SCRIPT, ...args], { encoding: "utf8" })
  return { status: r.status, out: r.stdout.trim(), err: r.stderr.trim() }
}

// The same function, sourced, as ezmodo-report.sh and ezmodo-promote.sh use it.
function sourced(version, sha) {
  const r = spawnSync("bash", ["-c", `. "$0"; candidate_label "$1" "$2"`, SCRIPT, version, sha], { encoding: "utf8" })
  return { status: r.status, out: r.stdout.trim() }
}

test("version + the first 12 characters of the commit, as semver build metadata", () => {
  assert.deepEqual(label("0.1.0", SHA), { status: 0, out: "0.1.0+4473e4a1b2c3", err: "" })
})

test("sourcing it gives the same answer as running it", () => {
  assert.deepEqual(sourced("0.1.0", SHA), { status: 0, out: "0.1.0+4473e4a1b2c3" })
})

test("the commit is lowercased, so one build has one label however it is spelled", () => {
  assert.equal(label("0.1.0", SHA.toUpperCase()).out, "0.1.0+4473e4a1b2c3")
})

test("a prerelease version keeps its own kind marker in front of the build metadata", () => {
  assert.equal(label("0.2.0-rc.1", SHA).out, "0.2.0-rc.1+4473e4a1b2c3")
})

test("the commit part can never make ezmodo read the kind as alpha, beta or rc", () => {
  // ezmodo's inferKind is a substring test on the lowercased label; a GA
  // version must stay GA whatever the sha. Hex has no r, l, p, h or t.
  for (const sha of [SHA, "abcdefabcdef0000000000000000000000000000", "beefcafe1234"]) {
    const out = label("1.0.0", sha).out.toLowerCase()
    assert.ok(!/alpha|beta|rc|-/.test(out), out)
  }
})

test("two commits that share a 7-character prefix still get two labels", () => {
  const other = SHA.slice(0, 7) + "f".repeat(33)
  assert.notEqual(label("0.1.0", SHA).out, label("0.1.0", other).out)
})

for (const [name, args, why] of [
  ["no version", ["", SHA], /no version/],
  ["a version that already has build metadata", ["0.1.0+build.5", SHA], /already has build metadata/],
  ["no commit", ["0.1.0", ""], /not a sha/],
  ["a 7-character short sha", ["0.1.0", SHA.slice(0, 7)], /at least 12/],
  ["something that is not hex", ["0.1.0", "main-branch-head"], /not a sha/],
]) {
  test(`refuses ${name}`, () => {
    const r = label(...args)
    assert.equal(r.status, 1)
    assert.equal(r.out, "")
    assert.match(r.err, why)
  })
}
