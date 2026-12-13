/**
 * Paragraph numbers (ezquill T:1265): "¶4" resolves to the same block the
 * writer sees numbered 4 in the app, per the contract in src/lib/paragraphs.js.
 */
import { test, describe, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import { TOOLS } from '../src/tools/index.js';
import { withRequest } from '../src/lib/request-context.js';
import { paragraphAt, paragraphsOf } from '../src/lib/paragraphs.js';
import { Code } from '../src/lib/errors.js';

const tool = (name) => TOOLS.find((t) => t.name === name);
const run = (name, args) => withRequest({ token: 't' }, () => tool(name).handler(args));

/** Routes match by path suffix, first match wins; every request is recorded. */
function stub(routes) {
  const sent = [];
  globalThis.fetch = async (url, init) => {
    const u = new URL(url);
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(init.body) : undefined;
    sent.push({ path: u.pathname, method, body });
    for (const [pattern, respond] of Object.entries(routes)) {
      const [m, suffix] = pattern.includes(' ') ? pattern.split(' ') : ['*', pattern];
      if ((m === '*' || m === method) && u.pathname.endsWith(suffix)) {
        const value = typeof respond === 'function' ? respond(body, u) : respond;
        return { ok: true, status: 200, json: async () => value };
      }
    }
    return { ok: true, status: 200, json: async () => ({}) };
  };
  return sent;
}

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

const doc = (text) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
const written = (id, order, text, over = {}) => ({
  id, nodeType: 'block', order, hasProse: true, contentVersion: 1,
  content: { plainText: text, document: doc(text) }, ...over,
});
const planned = (id, order, plan) => ({ id, nodeType: 'block', order, hasProse: false, metadata: { plan } });

// Deliberately out of order, with a frame, a structural child and a
// soft-deleted block mixed in: none of those may shift a number.
const CHILDREN = [
  written('b3', 30, 'The door held.'),
  { id: 'f1', nodeType: 'frame', order: 5 },
  written('b1', 10, 'She arrived late.'),
  { id: 'gone', nodeType: 'block', order: 15, hasProse: true, deletedAt: '2026-12-01T00:00:00Z', content: { plainText: 'Cut.' } },
  planned('b2', 20, 'She finds the ticket was wrong'),
  { id: 'sc', nodeType: 'scene', order: 1 },
];
const list = { nodes: CHILDREN, hasMore: false };

describe('the numbering rule', () => {
  test('live blocks by order, planned ones counted, nothing else', () => {
    const ps = paragraphsOf(CHILDREN);
    assert.deepEqual(ps.map((p) => [p.number, p.id]), [[1, 'b1'], [2, 'b2'], [3, 'b3']]);
    assert.deepEqual(ps[1], { number: 2, id: 'b2', text: '', plan: 'She finds the ticket was wrong', written: false });
    assert.equal(ps[0].text, 'She arrived late.');
    assert.equal(ps[0].written, true);
  });

  test('equal order breaks the tie by id, as the API and the app do', () => {
    const tied = [
      { id: 'zz', nodeType: 'block', order: 1 },
      { id: 'aa', nodeType: 'block', order: 1 },
      { id: 'mm', nodeType: 'block', order: 0 },
    ];
    assert.deepEqual(paragraphsOf(tied).map((p) => p.id), ['mm', 'aa', 'zz']);
  });

  test('out of range names the count and says to re-read', () => {
    assert.throws(() => paragraphAt(CHILDREN, 4), (e) => {
      assert.equal(e.code, Code.NOT_FOUND);
      assert.match(e.message, /has 3 paragraphs/);
      assert.match(e.message, /read_scene again/);
      return true;
    });
    assert.throws(() => paragraphAt(CHILDREN, 0), /numbered from 1/);
    assert.throws(() => paragraphAt(CHILDREN, 1.5), /numbered from 1/);
    assert.throws(() => paragraphAt([], 1), /no paragraphs/);
  });
});

describe('read_scene paragraphs', () => {
  test('numbers the blocks and keeps prose for compatibility', async () => {
    stub({
      '/nodes/s/entities': { cast: [] },
      '/nodes/s': { id: 's', title: 'Arrival', nodeType: 'scene', hasProse: false },
      '/nodes': list,
    });
    const scene = await run('read_scene', { projectId: 'p', nodeId: 's' });
    assert.deepEqual(scene.paragraphs.map((p) => p.number), [1, 2, 3]);
    assert.deepEqual(scene.paragraphs.map((p) => p.id), ['b1', 'b2', 'b3']);
    assert.equal(scene.prose, 'She arrived late.\n\nThe door held.');
    assert.ok(!scene.prose.includes('Cut.'), 'a soft-deleted block is not prose either');
  });

  test('a section with no blocks has no paragraphs key', async () => {
    stub({
      '/nodes/s/entities': { cast: [] },
      '/nodes/s': { id: 's', title: 'Old', nodeType: 'chapter', hasProse: true, content: { plainText: 'Direct.' } },
      '/nodes': { nodes: [], hasMore: false },
    });
    const scene = await run('read_scene', { projectId: 'p', nodeId: 's' });
    assert.equal(scene.paragraphs, undefined);
  });
});

describe('write_draft by paragraph', () => {
  test('fill_plan writes into ¶2', async () => {
    const sent = stub({
      'PUT /blocks': (body) => ({ blocks: body.blocks, refused: [] }),
      '/nodes': list,
    });
    const out = await run('write_draft', { projectId: 'p', nodeId: 's', action: 'fill_plan', paragraph: 2, text: 'It was.' });
    const put = sent.find((r) => r.method === 'PUT');
    assert.deepEqual(put.body.blocks.filter((b) => b.content).map((b) => b.id), ['b2']);
    assert.equal(out.filled, 'b2');
    assert.equal(out.paragraph, 2);
  });

  test('fill_plan refuses a number past the end and writes nothing', async () => {
    const sent = stub({ '/nodes': list });
    await assert.rejects(
      run('write_draft', { projectId: 'p', nodeId: 's', action: 'fill_plan', paragraph: 9, text: 'x' }),
      /has 3 paragraphs/
    );
    assert.ok(!sent.some((r) => r.method === 'PUT'));
  });

  test('fill_plan refuses a blockId that disagrees with the number', async () => {
    stub({ '/nodes': list });
    await assert.rejects(
      run('write_draft', { projectId: 'p', nodeId: 's', action: 'fill_plan', paragraph: 2, blockId: 'b3', text: 'x' }),
      /changed since it was read/
    );
  });

  test('revise with a quote looks in that paragraph alone', async () => {
    // "held" would be fine scene-wide too; the point is that the anchor lands
    // on ¶3's block, in its own positions.
    const sent = stub({
      'POST /comments': { id: 'c1' },
      '/nodes/b3': CHILDREN[0],
      '/nodes': list,
    });
    const out = await run('write_draft', {
      projectId: 'p', nodeId: 's', action: 'revise', paragraph: 3, quote: 'held', replacement: 'gave',
    });
    const post = sent.find((r) => r.method === 'POST');
    assert.ok(post.path.endsWith('/nodes/b3/comments'));
    assert.deepEqual(post.body.anchor, { from: 10, to: 14, text: 'held' });
    assert.equal(out.paragraph, 3);
  });

  test('revise with no quote proposes replacing the whole paragraph', async () => {
    const sent = stub({
      'POST /comments': { id: 'c1' },
      '/nodes/b1': CHILDREN[2],
      '/nodes': list,
    });
    const out = await run('write_draft', {
      projectId: 'p', nodeId: 's', action: 'revise', paragraph: 1, replacement: 'She was early.',
    });
    const post = sent.find((r) => r.method === 'POST');
    assert.deepEqual(post.body.anchor, { from: 1, to: 18, text: 'She arrived late.' });
    assert.equal(out.quoted, 'She arrived late.');
  });

  test('revise on a planned paragraph says to fill it instead', async () => {
    stub({ '/nodes/b2': CHILDREN[4], '/nodes': list });
    await assert.rejects(
      run('write_draft', { projectId: 'p', nodeId: 's', action: 'revise', paragraph: 2, replacement: 'x' }),
      /planned but not written.*fill_plan/
    );
  });

  test('a quote outside the named paragraph is refused, naming it', async () => {
    stub({ '/nodes/b1': CHILDREN[2], '/nodes': list });
    await assert.rejects(
      run('write_draft', { projectId: 'p', nodeId: 's', action: 'revise', paragraph: 1, quote: 'door', replacement: 'gate' }),
      /not in paragraph 1/
    );
  });
});

describe('manage_feedback by paragraph', () => {
  test('a comment on ¶3 is posted on its block, anchored on the whole paragraph', async () => {
    const sent = stub({
      'POST /comments': { id: 'c9' },
      '/nodes/b3': CHILDREN[0],
      '/nodes': list,
    });
    const out = await run('manage_feedback', { projectId: 'p', action: 'comment', nodeId: 's', paragraph: 3, body: 'Too abrupt?' });
    const post = sent.find((r) => r.method === 'POST');
    assert.ok(post.path.endsWith('/nodes/b3/comments'));
    assert.deepEqual(post.body.anchor, { from: 1, to: 15, text: 'The door held.' });
    assert.deepEqual(out, { commented: 'c9', paragraph: 3 });
  });

  test('out of range is refused before anything is posted', async () => {
    const sent = stub({ '/nodes': list });
    await assert.rejects(
      run('manage_feedback', { projectId: 'p', action: 'comment', nodeId: 's', paragraph: 7, body: 'x' }),
      /has 3 paragraphs/
    );
    assert.ok(!sent.some((r) => r.method === 'POST'));
  });
});

describe('manage_outline by paragraph', () => {
  test('set_plan on ¶2 of the section patches that block', async () => {
    const sent = stub({
      'PATCH /nodes/b2': (body) => ({ ...CHILDREN[4], metadata: body.metadata }),
      'GET /nodes/b2': CHILDREN[4],
      '/nodes': list,
    });
    await run('manage_outline', { projectId: 'p', action: 'set_plan', nodeId: 's', paragraph: 2, plan: 'New plan' });
    const patch = sent.find((r) => r.method === 'PATCH');
    assert.ok(patch.path.endsWith('/nodes/b2'));
    assert.equal(patch.body.metadata.plan, 'New plan');
  });

  test('delete on ¶1 deletes that block, not the section', async () => {
    const sent = stub({ '/nodes': list });
    const out = await run('manage_outline', { projectId: 'p', action: 'delete', nodeId: 's', paragraph: 1 });
    const del = sent.find((r) => r.method === 'DELETE');
    assert.ok(del.path.endsWith('/nodes/b1'));
    assert.equal(out.deleted, 'b1');
  });

  test('paragraph on an action that cannot take one is refused', async () => {
    const sent = stub({ '/nodes': list });
    await assert.rejects(
      run('manage_outline', { projectId: 'p', action: 'rename', nodeId: 's', paragraph: 1, title: 'x' }),
      /for set_plan and delete/
    );
    assert.equal(sent.length, 0);
  });
});
