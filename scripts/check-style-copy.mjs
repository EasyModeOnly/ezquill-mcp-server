#!/usr/bin/env node
/**
 * Keep the connector's copy of ezQuill's style check identical to ezQuill's
 * main (ezquill T:1166, DEC:350; modelled on scripts/check-forgejo-workflows.sh).
 *
 * # Why a copy
 *
 * check_style must return exactly the notes the writer sees in the editor, and
 * the rules are ezQuill's TypeScript. There is no shared package for them (the
 * only one, @ezquill/rpg-5e, holds the 5e rules, and prose style in a package
 * named for 5e would mislead), so DEC:350 copies them. A copy rots silently,
 * so this check fails the moment the copy and ezQuill's main differ by a byte.
 *
 * # What is copied
 *
 * Not a hand-kept list: the module CLOSURE of ENTRY in ezQuill, i.e. every
 * file it imports, transitively, as Node will actually load it (imports left
 * after type stripping, so `import type` pulls nothing in), plus the dynamic
 * `import('./data/words.json')`. Each file lands at its own path under
 * src/vendor/ezquill/, so `@/lib/...` and `./x` resolve there the same way
 * they do in ezQuill. The entry is the editor's adapter rather than the bare
 * engine because the adapter is where a project's settings become engine
 * options (which rules run, speech, the writer's phrases): copying it is what
 * makes "the same notes the editor shows" true by construction.
 *
 * How the copy RUNS is src/lib/style-check.js (Node's own type stripping, no
 * build step), which is why it can stay byte-exact.
 *
 * # Usage
 *
 *   node scripts/check-style-copy.mjs [--fix] [--ezquill <clone>] [--ref <ref>] [--no-fetch]
 *       Compare against <ref> (default origin/main) of an ezQuill clone
 *       (default $EZQUILL_DIR, else ../ezquill beside this repo), after
 *       `git fetch origin main` so "main" means the real one, not the last
 *       fetch. --fix re-copies and rewrites the manifest; commit the result.
 *   node scripts/check-style-copy.mjs --source <dir> [--fix]
 *       Compare against a plain directory (an ezQuill working tree; tests).
 *   node scripts/check-style-copy.mjs --offline
 *       No ezQuill at all: check the copy still matches the manifest written
 *       by the last --fix (src/vendor/ezquill/COPY.json), i.e. nobody edited
 *       it by hand. This is what CI runs: neither repo's CI can read the other,
 *       both being private on Forgejo with no cross-repo token (T:1166).
 *
 * Exit 0 when identical, 1 on drift, 2 on a usage or environment error.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as nodeModule from 'node:module';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const VENDOR_DIR = join(REPO, 'src', 'vendor', 'ezquill');
export const MANIFEST = 'COPY.json';
export const ENTRY = ['components/editor/style-check/adapter.ts'];

/** How tsconfig and Next resolve an extensionless specifier. */
const CANDIDATES = ['', '.ts', '.tsx', '/index.ts'];

/**
 * Specifiers Node will load from this module, read from the TYPE-STRIPPED
 * code: static imports and re-exports, side-effect imports, and literal
 * dynamic imports. Comments are stripped first so prose that happens to say
 * `from './x'` adds nothing.
 */
export function specifiersOf(tsSource) {
  const code = nodeModule
    .stripTypeScriptTypes(tsSource, { mode: 'strip' })
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
  const found = new Set();
  const patterns = [
    /\b(?:import|export)\s[^'";]*?\bfrom\s*['"]([^'"]+)['"]/g,
    /\bimport\s*['"]([^'"]+)['"]/g,
    /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const re of patterns) for (const m of code.matchAll(re)) found.add(m[1]);
  return [...found];
}

/**
 * The closure of ENTRY in a source. `read(path)` returns a file's bytes, or
 * null when there is no such file. Returns Map<path, Buffer>, paths relative
 * to the ezQuill root with forward slashes. A specifier that is neither
 * relative nor `@/` (a package) fails: the copy cannot carry a dependency.
 */
export function closureOf(read, entry = ENTRY) {
  const files = new Map();
  const queue = [...entry];
  const resolveFrom = (from, spec) => {
    let base;
    if (spec.startsWith('@/')) base = spec.slice(2);
    else if (spec.startsWith('./') || spec.startsWith('../')) base = posix.normalize(posix.join(posix.dirname(from), spec));
    else throw new Error(`${from} imports "${spec}", a package; the style check's copy cannot carry dependencies.`);
    for (const suffix of CANDIDATES) {
      const path = base + suffix;
      if (files.has(path) || read(path) !== null) return path;
    }
    throw new Error(`${from} imports "${spec}", which is not in the source.`);
  };
  while (queue.length > 0) {
    const path = queue.shift();
    if (files.has(path)) continue;
    const bytes = read(path);
    if (bytes === null) throw new Error(`${path} is not in the source.`);
    files.set(path, bytes);
    if (/\.tsx?$/.test(path)) {
      for (const spec of specifiersOf(bytes.toString('utf8'))) queue.push(resolveFrom(path, spec));
    }
  }
  return new Map([...files].sort(([a], [b]) => a.localeCompare(b)));
}

/** A reader over a plain directory. */
export function directoryReader(dir) {
  return (path) => {
    const full = join(dir, ...path.split('/'));
    return existsSync(full) && statSync(full).isFile() ? readFileSync(full) : null;
  };
}

/** A reader over a git ref of a clone (`git cat-file blob`, so a directory is not a file). */
export function gitReader(dir, ref) {
  return (path) => {
    try {
      return execFileSync('git', ['-C', dir, 'cat-file', 'blob', `${ref}:${path}`], { stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 << 20 });
    } catch {
      return null;
    }
  };
}

/** Every file in the copy, manifest excluded, as Map<path, Buffer>. */
export function vendorFiles(vendorDir = VENDOR_DIR) {
  const out = new Map();
  if (!existsSync(vendorDir)) return out;
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else {
        const path = relative(vendorDir, full).split(sep).join('/');
        if (path !== MANIFEST) out.set(path, readFileSync(full));
      }
    }
  };
  walk(vendorDir);
  return out;
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/**
 * What differs between the copy and a source closure: files changed, missing
 * from the copy, and in the copy but no longer in the closure. Empty = same.
 */
export function diffCopy(expected, actual) {
  const problems = [];
  for (const [path, bytes] of expected) {
    const have = actual.get(path);
    if (!have) problems.push(`missing from the copy: ${path}`);
    else if (!have.equals(bytes)) problems.push(`differs from ezQuill: ${path}`);
  }
  for (const path of actual.keys()) if (!expected.has(path)) problems.push(`no longer imported by ezQuill: ${path}`);
  return problems;
}

/** Replace the copy with `expected` and record the manifest. */
export function writeCopy(expected, { vendorDir = VENDOR_DIR, commit = null } = {}) {
  rmSync(vendorDir, { recursive: true, force: true });
  for (const [path, bytes] of expected) {
    const full = join(vendorDir, ...path.split('/'));
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, bytes);
  }
  const manifest = {
    note: 'Written by scripts/check-style-copy.mjs --fix. Do not edit this directory by hand: change ezQuill, then re-copy.',
    source: 'EasyModeOnly/ezquill',
    commit,
    entry: ENTRY,
    files: Object.fromEntries([...expected].map(([path, bytes]) => [path, sha256(bytes)])),
  };
  writeFileSync(join(vendorDir, MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`);
}

/** Problems between the copy and the manifest its last --fix wrote. */
export function checkAgainstManifest(vendorDir = VENDOR_DIR) {
  const path = join(vendorDir, MANIFEST);
  if (!existsSync(path)) return [`no ${MANIFEST}: run with --fix against ezQuill`];
  const { files } = JSON.parse(readFileSync(path, 'utf8'));
  const actual = vendorFiles(vendorDir);
  const problems = [];
  for (const [file, hash] of Object.entries(files)) {
    const have = actual.get(file);
    if (!have) problems.push(`missing from the copy: ${file}`);
    else if (sha256(have) !== hash) problems.push(`edited by hand (differs from what was copied): ${file}`);
  }
  for (const file of actual.keys()) if (!(file in files)) problems.push(`not copied from ezQuill: ${file}`);
  return problems;
}

function parseArgs(argv) {
  const args = { fix: false, offline: false, fetch: true, ref: 'origin/main', source: null, ezquill: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--fix') args.fix = true;
    else if (a === '--offline') args.offline = true;
    else if (a === '--no-fetch') args.fetch = false;
    else if (a === '--ref') args.ref = argv[++i];
    else if (a === '--source') args.source = argv[++i];
    else if (a === '--ezquill') args.ezquill = argv[++i];
    else throw new Error(`unknown argument ${a}`);
  }
  return args;
}

function main() {
  const say = (line) => console.log(`check-style-copy: ${line}`);
  const fail = (line, code = 1) => {
    console.error(`check-style-copy: ${line}`);
    process.exit(code);
  };
  if (typeof nodeModule.stripTypeScriptTypes !== 'function') fail(`needs Node 22.13 or later; this is ${process.version}.`, 2);

  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (err) {
    fail(err.message, 2);
  }

  if (args.offline) {
    const problems = checkAgainstManifest();
    if (problems.length > 0) fail(`${problems.join('\n  ')}\n  Change ezQuill instead, then run with --fix against it.`);
    say(`OK (matches ${MANIFEST}; not compared with ezQuill's main, which CI cannot read)`);
    return;
  }

  let read;
  let commit = null;
  let from;
  if (args.source) {
    read = directoryReader(resolve(args.source));
    from = args.source;
  } else {
    const dir = resolve(args.ezquill ?? process.env.EZQUILL_DIR ?? join(REPO, '..', 'ezquill'));
    if (!existsSync(join(dir, '.git'))) fail(`no ezQuill clone at ${dir}: pass --ezquill <dir> or set EZQUILL_DIR.`, 2);
    if (args.fetch) {
      try {
        execFileSync('git', ['-C', dir, 'fetch', '-q', 'origin', 'main'], { stdio: 'inherit' });
      } catch {
        fail(`could not fetch ezQuill's main in ${dir}; pass --no-fetch to compare with what is there.`, 2);
      }
    }
    commit = execFileSync('git', ['-C', dir, 'rev-parse', args.ref], { encoding: 'utf8' }).trim();
    read = gitReader(dir, args.ref);
    from = `${args.ref} (${commit.slice(0, 12)})`;
  }

  let expected;
  try {
    expected = closureOf(read);
  } catch (err) {
    fail(err.message, 2);
  }
  const problems = diffCopy(expected, vendorFiles());
  if (problems.length === 0 && !args.fix) {
    say(`OK (${expected.size} files identical to ezQuill ${from})`);
    return;
  }
  if (args.fix) {
    writeCopy(expected, { commit });
    say(`copied ${expected.size} files from ezQuill ${from}; commit src/vendor/ezquill.`);
    return;
  }
  fail(
    `the copy is behind ezQuill ${from}:\n  ${problems.join('\n  ')}\n` +
      '  Run node scripts/check-style-copy.mjs --fix, run the tests, and commit the result.'
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
