// Test helper for the bash scripts that call ezmodo with curl (the deployment
// report, the release gate, the production promotion): runs one with a fake
// `curl` first on PATH, which answers with canned HTTP codes and bodies and
// records what it was sent. Not a test itself (no .test.mjs suffix).
//
// One canned answer (`code`/`body`/`curlExit`) serves every call. A script
// that makes several calls passes `responses` instead, one per call in order;
// calls past the end of the list get the last one.

import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, writeFileSync, chmodSync, existsSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const STUB = `#!/usr/bin/env bash
out=""; data=""; method=""; url=""
while [ $# -gt 0 ]; do
  case "$1" in
    -o) out="$2"; shift ;;
    -d) data="$2"; shift ;;
    -X) method="$2"; shift ;;
    http://*|https://*) url="$1" ;;
  esac
  shift
done
n=$(cat "$STUB_DIR/count" 2>/dev/null || echo 0)
n=$((n + 1))
echo "$n" > "$STUB_DIR/count"
printf '%s' "$data" > "$STUB_DIR/sent"
printf '%s' "$data" > "$STUB_DIR/sent.$n"
printf '%s' "\${method:-GET}" > "$STUB_DIR/method.$n"
printf '%s' "$url" > "$STUB_DIR/url.$n"
i=$n
while [ "$i" -gt 1 ] && [ ! -e "$STUB_DIR/code.$i" ]; do i=$((i - 1)); done
if [ "$(cat "$STUB_DIR/exit.$i")" != "0" ]; then exit "$(cat "$STUB_DIR/exit.$i")"; fi
[ -n "$out" ] && cat "$STUB_DIR/body.$i" > "$out"
cat "$STUB_DIR/code.$i"
`

/**
 * @typedef {{code?: string, body?: string, curlExit?: number}} CannedResponse
 * @param {string} script path to the bash script
 * @param {{env?: Record<string,string>, code?: string, body?: string, curlExit?: number, responses?: CannedResponse[], args?: string[], cwd?: string}} opts
 * @returns {{status: number|null, stdout: string, stderr: string, sent: string|null, outputs: string, summary: string, calls: {method: string, url: string, data: string}[]}}
 */
export function runWithCurlStub(script, { env = {}, code = "200", body = "{}", curlExit = 0, responses, args = [], cwd } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "curl-stub-"))
  writeFileSync(join(dir, "curl"), STUB)
  chmodSync(join(dir, "curl"), 0o755)
  const canned = responses?.length ? responses : [{ code, body, curlExit }]
  canned.forEach((r, i) => {
    writeFileSync(join(dir, `code.${i + 1}`), r.code ?? "200")
    writeFileSync(join(dir, `body.${i + 1}`), r.body ?? "{}")
    writeFileSync(join(dir, `exit.${i + 1}`), String(r.curlExit ?? 0))
  })
  const outputs = join(dir, "github_output")
  const summary = join(dir, "step_summary")
  writeFileSync(outputs, "")
  writeFileSync(summary, "")
  const r = spawnSync("bash", [script, ...args], {
    cwd,
    encoding: "utf8",
    env: {
      PATH: `${dir}:${process.env.PATH}`,
      HOME: process.env.HOME ?? dir,
      GITHUB_OUTPUT: outputs,
      GITHUB_STEP_SUMMARY: summary,
      STUB_DIR: dir,
      ...env,
    },
  })
  const sentPath = join(dir, "sent")
  const count = existsSync(join(dir, "count")) ? Number(readFileSync(join(dir, "count"), "utf8")) : 0
  const calls = []
  for (let n = 1; n <= count; n++) {
    calls.push({
      method: readFileSync(join(dir, `method.${n}`), "utf8"),
      url: readFileSync(join(dir, `url.${n}`), "utf8"),
      data: readFileSync(join(dir, `sent.${n}`), "utf8"),
    })
  }
  return {
    status: r.status,
    stdout: r.stdout,
    stderr: r.stderr,
    sent: existsSync(sentPath) ? readFileSync(sentPath, "utf8") : null,
    outputs: readFileSync(outputs, "utf8"),
    summary: readFileSync(summary, "utf8"),
    calls,
  }
}
