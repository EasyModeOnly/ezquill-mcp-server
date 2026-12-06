// node --test __tests__/ci/ezmodo-promote.test.js
//
// The production promotion's branches (task #488). It runs AFTER the deploy,
// so unlike the release gate every failure is red: a release that is live but
// silently not shipped in ezmodo is the bug it exists to fix.
import { test } from "node:test"
import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import { runWithCurlStub } from "./curl-stub.js"

const SCRIPT = fileURLToPath(new URL("../../scripts/ci/ezmodo-promote.sh", import.meta.url))
const ENV = {
  EZMODO_API_KEY: "k",
  EZMODO_API_URL: "https://ezmodo.example/api/",
  EZMODO_PROJECT_ID: "ZqXaExQVRddEVBPj2woF",
  DELIVERABLE: "api",
  VERSION: "0.2.0",
  TARGET_ENV: "production",
  COMMIT_SHA: "0123456789ABCDEF0123456789abcdef01234567",
  RUN_URL: "https://github.com/o/r/actions/runs/1",
}
const LABEL = "0.2.0+0123456789ab"
const found = (status = "active") => ({ code: "200", body: JSON.stringify({ id: "cand-1", versionLabel: LABEL, status }) })
const promoted = { code: "201", body: JSON.stringify({ promotion: { id: "p-1", verdict: "go" }, readiness: { verdict: "go" } }) }
const blocked = {
  code: "409",
  body: JSON.stringify({
    error: "blocked",
    code: "release_blocked",
    blocking: [
      { name: "Core smoke", type: "suite_pass_rate", reason: "no run bound to this candidate", blocking: true, howToWaive: "waive with a reason" },
      { name: "Billing", type: "suite_pass_rate", reason: "pass rate 80% < 100%", blocking: true },
    ],
    details: { nextAction: "Run the Billing suite" },
  }),
}

test("looks the build up by its own label, then promotes it with one compact line", () => {
  const r = runWithCurlStub(SCRIPT, { env: ENV, responses: [found(), promoted] })
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(r.calls.length, 2)
  const [lookup, promote] = r.calls
  assert.equal(lookup.method, "GET")
  assert.equal(
    lookup.url,
    "https://ezmodo.example/api/v1/releases/candidates/lookup?projectId=ZqXaExQVRddEVBPj2woF&deliverable=api&version=0.2.0&candidate=0.2.0%2B0123456789ab",
    "the + is encoded, or it reads as a space",
  )
  assert.equal(promote.method, "POST")
  assert.equal(promote.url, "https://ezmodo.example/api/v1/release-candidates/cand-1/promote")
  assert.ok(!promote.data.includes("\n"), "a multi-line body meets the WAF")
  const body = JSON.parse(promote.data)
  assert.equal(body.environment, "production")
  assert.equal(body.source, "github-actions")
  assert.match(body.notes, /actions\/runs\/1/)
  assert.match(r.summary, /Shipped api 0\.2\.0\+0123456789ab/)
})

test("a 200 from promote counts as shipped too", () => {
  const r = runWithCurlStub(SCRIPT, { env: ENV, responses: [found(), { ...promoted, code: "200" }] })
  assert.equal(r.status, 0)
})

test("an already shipped candidate is not promoted again (a re-run)", () => {
  const r = runWithCurlStub(SCRIPT, { env: ENV, responses: [found("shipped")] })
  assert.equal(r.status, 0)
  assert.equal(r.calls.length, 1, "no POST")
  assert.match(r.summary, /already shipped/)
})

test("409: red, naming each blocking gate and how to resolve it", () => {
  const r = runWithCurlStub(SCRIPT, { env: ENV, responses: [found(), blocked] })
  assert.equal(r.status, 1)
  assert.match(r.stdout, /::error title=Blocking gate for 0\.2\.0\+0123456789ab::Core smoke: no run bound to this candidate/)
  assert.match(r.stdout, /::error title=Blocking gate for 0\.2\.0\+0123456789ab::Billing: pass rate 80% < 100%/)
  assert.match(r.summary, /- \*\*Core smoke\*\*: no run bound to this candidate _To waive: waive with a reason_/)
  assert.match(r.summary, /- \*\*Billing\*\*/)
  assert.match(r.summary, /2 required gate\(s\)/)
  assert.match(r.summary, /Run the Billing suite/)
  assert.match(r.summary, /nothing was rolled back/)
  assert.match(r.summary, /Re-run failed jobs/)
})

test("a 409 that is not a gate refusal is still red", () => {
  const r = runWithCurlStub(SCRIPT, { env: ENV, responses: [found(), { code: "409", body: '{"error":"conflict"}' }] })
  assert.equal(r.status, 1)
  assert.match(r.stdout, /HTTP 409 conflict/)
})

test("a missing scope names the scope to add", () => {
  const body = JSON.stringify({ error: "This needs the 'write:projects' permission", code: "missing_scope", requiredScope: "write:projects" })
  const r = runWithCurlStub(SCRIPT, { env: ENV, responses: [found(), { code: "403", body }] })
  assert.equal(r.status, 1)
  assert.match(r.stdout, /lacks the 'write:projects' scope/)
  assert.match(r.summary, /Settings → API keys/)
})

for (const [name, response] of [
  ["a 5xx", { code: "503", body: "{}" }],
  ["an HTML 403 from Cloud Armor", { code: "403", body: "<html>denied</html>" }],
  ["ezmodo unreachable", { curlExit: 7 }],
]) {
  test(`promote failing with ${name} is red, with re-run instructions`, () => {
    const r = runWithCurlStub(SCRIPT, { env: ENV, responses: [found(), response] })
    assert.equal(r.status, 1, r.stdout)
    assert.match(r.stdout, /::error title=0\.2\.0\+0123456789ab was deployed but not shipped in ezmodo::Promotion (failed|refused)/)
    assert.match(r.summary, /Re-run failed jobs/)
  })

  test(`the lookup failing with ${name} is red and promotes nothing`, () => {
    const r = runWithCurlStub(SCRIPT, { env: ENV, responses: [response] })
    assert.equal(r.status, 1, r.stdout)
    assert.equal(r.calls.filter((c) => c.method === "POST").length, 0)
    assert.match(r.stdout, /Could not look up candidate/)
  })
}

test("the Cloud Armor page is named as such", () => {
  const r = runWithCurlStub(SCRIPT, { env: ENV, responses: [found(), { code: "403", body: "<html>denied</html>" }] })
  assert.match(r.stdout, /Cloud Armor/)
})

test("no candidate for the build: red, pointing at the report", () => {
  const r = runWithCurlStub(SCRIPT, { env: ENV, responses: [{ code: "404", body: '{"error":"release candidate not found"}' }] })
  assert.equal(r.status, 1)
  assert.equal(r.calls.length, 1)
  assert.match(r.stdout, /no candidate 0\.2\.0\+0123456789ab/)
  assert.match(r.summary, /report-production/)
})

test("a lookup answer without an id is red", () => {
  const r = runWithCurlStub(SCRIPT, { env: ENV, responses: [{ code: "200", body: "{}" }] })
  assert.equal(r.status, 1)
  assert.equal(r.calls.length, 1)
})

test("a rejected candidate is red and not promoted", () => {
  const r = runWithCurlStub(SCRIPT, { env: ENV, responses: [found("rejected")] })
  assert.equal(r.status, 1)
  assert.equal(r.calls.length, 1)
  assert.match(r.stdout, /rejected in ezmodo/)
})

for (const [name, env] of [
  ["no key", { ...ENV, EZMODO_API_KEY: "" }],
  ["no version", { ...ENV, VERSION: "" }],
  ["a commit that names no build", { ...ENV, COMMIT_SHA: "abc" }],
]) {
  test(`${name} is red and calls nothing`, () => {
    const r = runWithCurlStub(SCRIPT, { env })
    assert.equal(r.status, 1)
    assert.equal(r.calls.length, 0)
    assert.match(r.stdout, /::error title=/)
  })
}
