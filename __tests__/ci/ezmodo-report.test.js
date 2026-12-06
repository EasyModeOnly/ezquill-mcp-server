// node --test __tests__/ci/ezmodo-report.test.js
//
// The deployment report's branches. Its one promise is that it never fails a
// deploy, so every branch must exit 0, and the body must be ONE line of JSON
// (a multi-line body is refused by ezmodo's WAF with an HTML 403).
import { test } from "node:test"
import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import { runWithCurlStub } from "./curl-stub.js"

const SCRIPT = fileURLToPath(new URL("../../scripts/ci/ezmodo-report.sh", import.meta.url))

const ENV = {
  EZMODO_API_KEY: "k",
  EZMODO_API_URL: "https://ezmodo.example/api",
  EZMODO_PROJECT_ID: "ZqXaExQVRddEVBPj2woF",
  DELIVERABLE: "api",
  VERSION: "0.1.0",
  TARGET_ENV: "development",
  STATUS: "success",
  COMMIT_SHA: "0123456789abcdef0123456789abcdef01234567",
  RUN_URL: "https://github.com/x/y/actions/runs/1",
}

test("sends one compact line of JSON naming the build", () => {
  const r = runWithCurlStub(SCRIPT, { env: ENV, code: "201" })
  assert.equal(r.status, 0)
  assert.ok(!r.sent.includes("\n"), "the body must be a single line")
  assert.deepEqual(JSON.parse(r.sent), {
    projectId: "ZqXaExQVRddEVBPj2woF",
    deliverable: "api",
    version: "0.1.0",
    candidate: "0.1.0+0123456789ab",
    environment: "development",
    status: "success",
    commitSha: ENV.COMMIT_SHA,
    url: ENV.RUN_URL,
    source: "github-actions",
  })
  assert.match(r.stdout, /Reported api 0\.1\.0 -> development \(success\) as candidate 0\.1\.0\+0123456789ab/)
})

// Task #487: an unnamed report attaches to the version's first candidate.
test("names a candidate per build, so two commits at one version are two candidates", () => {
  const a = JSON.parse(runWithCurlStub(SCRIPT, { env: ENV, code: "201" }).sent)
  const b = JSON.parse(runWithCurlStub(SCRIPT, { env: { ...ENV, COMMIT_SHA: "fedcba9876543210fedcba9876543210fedcba98" }, code: "201" }).sent)
  assert.equal(a.version, b.version)
  assert.notEqual(a.candidate, b.candidate)
  assert.equal(b.candidate, "0.1.0+fedcba987654")
})

test("hands the bound candidate's id to the job's outputs", () => {
  const body = JSON.stringify({ deployment: { candidateId: "cand-1", versionLabel: "0.1.0+0123456789ab" } })
  const r = runWithCurlStub(SCRIPT, { env: ENV, code: "201", body })
  assert.equal(r.status, 0)
  assert.match(r.outputs, /^candidate_id=cand-1$/m)
  assert.doesNotMatch(r.stdout, /::warning/)
})

test("warns when ezmodo bound the report to a different label", () => {
  const body = JSON.stringify({ deployment: { candidateId: "cand-0", versionLabel: "0.1.0" } })
  const r = runWithCurlStub(SCRIPT, { env: ENV, code: "201", body })
  assert.equal(r.status, 0)
  assert.match(r.stdout, /::warning.*bound it to 0\.1\.0\./)
})

test("warns, and leaves the output empty, when ezmodo does not say which candidate", () => {
  const r = runWithCurlStub(SCRIPT, { env: ENV, code: "201", body: "{}" })
  assert.equal(r.status, 0)
  assert.match(r.outputs, /^candidate_id=$/m)
  assert.match(r.stdout, /::warning.*bind by commit/)
})

test("a commit that cannot name a build is not reported at all, and does not fail", () => {
  const r = runWithCurlStub(SCRIPT, { env: { ...ENV, COMMIT_SHA: "abc1234" } })
  assert.equal(r.status, 0)
  assert.equal(r.sent, null)
  assert.match(r.stdout, /::warning title=ezmodo deployment not reported::.*at least 12/)
})

test("a production report addresses the promoted commit's candidate", () => {
  const promoted = "89abcdef0123456789abcdef0123456789abcdef"
  const r = runWithCurlStub(SCRIPT, { env: { ...ENV, TARGET_ENV: "production", COMMIT_SHA: promoted }, code: "201" })
  const sent = JSON.parse(r.sent)
  assert.equal(sent.candidate, "0.1.0+89abcdef0123")
  assert.equal(sent.commitSha, promoted)
})

test("surfaces the server's warning on success", () => {
  const r = runWithCurlStub(SCRIPT, { env: ENV, code: "200", body: '{"warning":"no such deliverable"}' })
  assert.equal(r.status, 0)
  assert.match(r.stdout, /::warning title=ezmodo deployment report::no such deliverable/)
})

test("no key: a notice, no request, exit 0", () => {
  const r = runWithCurlStub(SCRIPT, { env: { ...ENV, EZMODO_API_KEY: "" } })
  assert.equal(r.status, 0)
  assert.equal(r.sent, null)
  assert.match(r.stdout, /::notice/)
})

test("no version: a notice, no request, exit 0", () => {
  const r = runWithCurlStub(SCRIPT, { env: { ...ENV, VERSION: "" } })
  assert.equal(r.status, 0)
  assert.equal(r.sent, null)
  assert.match(r.stdout, /No version for api/)
})

test("an HTML 403 is named as the load balancer, and does not fail", () => {
  const r = runWithCurlStub(SCRIPT, { env: ENV, code: "403", body: "<html><body>Forbidden</body></html>" })
  assert.equal(r.status, 0)
  assert.match(r.stdout, /::warning.*HTTP 403 an HTML page/)
})

test("an API error is quoted, and does not fail", () => {
  const r = runWithCurlStub(SCRIPT, { env: ENV, code: "403", body: '{"error":"missing scope write:releases"}' })
  assert.equal(r.status, 0)
  assert.match(r.stdout, /HTTP 403 missing scope write:releases/)
})

test("ezmodo unreachable: a warning, exit 0", () => {
  const r = runWithCurlStub(SCRIPT, { env: ENV, curlExit: 7 })
  assert.equal(r.status, 0)
  assert.match(r.stdout, /::warning.*HTTP 000/)
})
