/**
 * check_style (ezquill T:1166): ezQuill's style check run on a scene, with the
 * project's settings and ignored notes applied, and the drift check that keeps
 * the copied rules identical to ezQuill's main (DEC:350).
 *
 * Run against the real copied engine, with only the network stubbed: a stub of
 * the engine would assert the behaviour the stub was written to have.
 */
import { test, describe, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { TOOLS } from '../src/tools/index.js';
import { withRequest } from '../src/lib/request-context.js';
import {
  VENDOR_DIR,
  checkAgainstManifest,
  closureOf,
  diffCopy,
  directoryReader,
  vendorFiles,
} from '../scripts/check-style-copy.mjs';

const tool = (name) => TOOLS.find((t) => t.name === name);
const run = (args) => withRequest({ token: 't' }, () => tool('check_style').handler(args));

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

const doc = (text, type = 'paragraph') => ({ type: 'doc', content: [{ type, content: [{ type: 'text', text }] }] });
const written = (id, order, text, type) => ({
  id, nodeType: 'block', order, hasProse: true, contentVersion: 1,
  content: { plainText: text, document: doc(text, type) },
});
const planned = (id, order, plan) => ({ id, nodeType: 'block', order, hasProse: false, metadata: { plan } });

/** A scene, its blocks and the project's style-check state; every GET recorded. */
function stub({ blocks, settings = {}, dismissed = [], writingType = 'story' }) {
  const paths = [];
  globalThis.fetch = async (url) => {
    const u = new URL(url);
    paths.push(u.pathname);
    let body = {};
    if (u.pathname.endsWith('/style-check')) {
      body = { settings: { rules: null, singleQuotes: false, phrases: null, ...settings }, dismissed };
    } else if (u.pathname.endsWith('/nodes')) body = { nodes: blocks, hasMore: false };
    else if (u.pathname.endsWith('/nodes/s1')) body = { id: 's1', title: 'The harbour', nodeType: 'scene' };
    else if (u.pathname.endsWith('/projects/p1')) body = { id: 'p1', writingType };
    return { ok: true, status: 200, json: async () => body };
  };
  return paths;
}

const SCENE = [
  planned('b1', 10, 'She arrives'),
  written('b2', 20, 'There was a lamp in the window. She ran quickly to the door.'),
  written('b3', 30, '"There was a man here," he said.'),
  written('h', 5, 'There was a heading', 'heading'),
];

describe('check_style', () => {
  test('returns the notes, numbered as read_scene numbers paragraphs', async () => {
    const paths = stub({ blocks: SCENE });
    const out = await run({ projectId: 'p1', nodeId: 's1' });

    assert.ok(paths.some((p) => p.endsWith('/projects/p1/style-check')), 'reads the project settings');
    const dummy = out.notes.find((n) => n.rule === 'dummy-subject');
    assert.equal(dummy.paragraph, 3, 'the heading and the planned block keep their numbers');
    assert.equal(dummy.words, 'There was');
    assert.equal(dummy.sentence, 'There was a lamp in the window.');
    assert.ok(dummy.message.length > 0);
    assert.ok(dummy.suggestion);
    assert.equal(dummy.ruleName, '“There was…”, “It was…”');

    const verb = out.notes.find((n) => n.rule === 'weak-verb-adverb');
    assert.equal(verb.words, 'ran quickly');
    assert.ok(verb.strongerWords.includes('sprint'), 'the dictionary is loaded, as in the editor');

    assert.equal(out.ignoredByWriter, 0);
    assert.match(out.reminder, /revise/);
  });

  test('a heading is not prose', async () => {
    stub({ blocks: SCENE });
    const out = await run({ projectId: 'p1', nodeId: 's1' });
    assert.ok(!out.notes.some((n) => n.sentence.includes('heading')));
  });

  test('dialogue is exempt, unless the project checks it', async () => {
    stub({ blocks: SCENE });
    const skipped = await run({ projectId: 'p1', nodeId: 's1' });
    assert.ok(!skipped.notes.some((n) => n.paragraph === 4), 'nothing inside the quotes');
    assert.equal(skipped.dialogueChecked, false);

    stub({ blocks: SCENE, settings: { skipDialogue: false } });
    const checked = await run({ projectId: 'p1', nodeId: 's1' });
    assert.ok(checked.notes.some((n) => n.paragraph === 4 && n.rule === 'dummy-subject'));
    assert.equal(checked.dialogueChecked, true);
  });

  test('a note the writer ignored is left out', async () => {
    stub({ blocks: SCENE });
    const before = await run({ projectId: 'p1', nodeId: 's1' });
    const ignored = before.notes.find((n) => n.rule === 'dummy-subject');

    stub({ blocks: SCENE, dismissed: [{ findingId: ignored.id, at: '2026-12-15T00:00:00Z' }] });
    const after = await run({ projectId: 'p1', nodeId: 's1' });
    assert.ok(!after.notes.some((n) => n.id === ignored.id));
    assert.equal(after.notes.length, before.notes.length - 1, 'only that one');
    assert.equal(after.ignoredByWriter, 1);
  });

  test('a rule switched off is left out', async () => {
    stub({ blocks: SCENE, settings: { rules: { 'dummy-subject': false } } });
    const out = await run({ projectId: 'p1', nodeId: 's1' });
    assert.ok(!out.notes.some((n) => n.rule === 'dummy-subject'));
    assert.ok(out.notes.some((n) => n.rule === 'weak-verb-adverb'), 'the rest still run');
    assert.ok(out.rulesOff.includes('dummy-subject'));
  });

  test("the project type's defaults apply: Poetry runs no rules until switched on", async () => {
    stub({ blocks: SCENE, writingType: 'poetry' });
    assert.deepEqual((await run({ projectId: 'p1', nodeId: 's1' })).notes, []);
  });

  test('the writer\'s own phrases are checked', async () => {
    stub({
      blocks: [written('b1', 1, 'The door, needless to say, was locked.')],
      settings: { phrases: [{ phrase: 'needless to say', note: 'Then do not say it.' }] },
    });
    const out = await run({ projectId: 'p1', nodeId: 's1' });
    const mine = out.notes.find((n) => n.rule === 'your-phrases');
    assert.equal(mine.words.toLowerCase(), 'needless to say');
  });

  test('the description says notes are not edits, and points at revise', () => {
    const { description, annotations } = tool('check_style');
    assert.match(description, /NOT EDITS/);
    assert.match(description, /write_draft action "revise"/);
    assert.equal(annotations.readOnlyHint, true);
  });
});

describe('the copy of the style check', () => {
  const script = fileURLToPath(new URL('../scripts/check-style-copy.mjs', import.meta.url));

  /** A stand-in for ezQuill: the copy itself, laid out as ezQuill is. */
  function fakeEzquill() {
    const dir = mkdtempSync(join(tmpdir(), 'ezquill-'));
    cpSync(VENDOR_DIR, dir, { recursive: true });
    rmSync(join(dir, 'COPY.json'));
    return dir;
  }

  test('matches its manifest (nobody edited it by hand)', () => {
    assert.deepEqual(checkAgainstManifest(), []);
  });

  test('is the whole closure of the adapter, and nothing else', () => {
    const dir = fakeEzquill();
    try {
      assert.deepEqual(diffCopy(closureOf(directoryReader(dir)), vendorFiles()), []);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('FAILS when ezQuill changed a rule the copy has not caught up with', () => {
    const dir = fakeEzquill();
    try {
      const rule = join(dir, 'lib/style-check/rules/hedge.ts');
      writeFileSync(rule, `${readFileSync(rule, 'utf8')}\n// changed in ezQuill\n`);
      const problems = diffCopy(closureOf(directoryReader(dir)), vendorFiles());
      assert.deepEqual(problems, ['differs from ezQuill: lib/style-check/rules/hedge.ts']);

      const cli = spawnSync(process.execPath, [script, '--source', dir], { encoding: 'utf8' });
      assert.equal(cli.status, 1, cli.stderr);
      assert.match(cli.stderr, /behind ezQuill/);
      assert.match(cli.stderr, /--fix/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('FAILS when ezQuill imports a file the copy does not have', () => {
    const dir = fakeEzquill();
    try {
      const registry = join(dir, 'lib/style-check/registry.ts');
      writeFileSync(registry, `import { extra } from './rules/extra';\n${readFileSync(registry, 'utf8')}`);
      writeFileSync(join(dir, 'lib/style-check/rules/extra.ts'), 'export const extra = 1;\n');
      const problems = diffCopy(closureOf(directoryReader(dir)), vendorFiles());
      assert.ok(problems.includes('missing from the copy: lib/style-check/rules/extra.ts'), problems.join('\n'));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('passes when the source is the same', () => {
    const dir = fakeEzquill();
    try {
      const cli = spawnSync(process.execPath, [script, '--source', dir], { encoding: 'utf8' });
      assert.equal(cli.status, 0, cli.stderr);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('--offline FAILS on a hand edit of the copy', () => {
    const dir = mkdtempSync(join(tmpdir(), 'vendor-'));
    try {
      cpSync(VENDOR_DIR, dir, { recursive: true });
      assert.deepEqual(checkAgainstManifest(dir), []);
      const engine = join(dir, 'lib/style-check/engine.ts');
      writeFileSync(engine, readFileSync(engine, 'utf8').replace('skipDialogue', 'skipDialog'));
      assert.deepEqual(checkAgainstManifest(dir), [
        'edited by hand (differs from what was copied): lib/style-check/engine.ts',
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
