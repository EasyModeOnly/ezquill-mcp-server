/**
 * lookup_rule (ezquill T:1015): the 5e-compatible rules reference, read-only.
 * Every answer carrying SRD text carries its CC-BY attribution, and a server
 * with no rules loaded says so rather than answering empty.
 */
import { test, describe, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import { TOOLS } from '../src/tools/index.js';
import { withRequest } from '../src/lib/request-context.js';
import { Code } from '../src/lib/errors.js';
import { isRemoteSafe } from '../src/lib/remote-tools.js';

const tool = (name) => TOOLS.find((t) => t.name === name);
const run = (name, args) => withRequest({ token: 't' }, () => tool(name).handler(args));

/**
 * Records every request. Routes are `METHOD /path-suffix`, tried in order, so a
 * more specific suffix goes first. A value with `fail` answers that status.
 */
function stub(routes) {
  const sent = [];
  globalThis.fetch = async (url, init) => {
    const u = new URL(url);
    const method = init?.method ?? 'GET';
    sent.push({ path: u.pathname, method, query: u.searchParams });
    for (const [pattern, respond] of Object.entries(routes)) {
      const [m, suffix] = pattern.split(' ');
      if (m === method && u.pathname.endsWith(suffix)) {
        const value = typeof respond === 'function' ? respond(u) : respond;
        if (value?.fail) {
          return { ok: false, status: value.fail, statusText: 'Bad', json: async () => ({ error: { message: 'nope' } }) };
        }
        return { ok: true, status: 200, json: async () => value };
      }
    }
    return { ok: false, status: 404, statusText: 'Not Found', json: async () => ({ error: { message: 'not found' } }) };
  };
  return sent;
}

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const SOURCE = {
  id: 'srd-5.2.1',
  name: 'System Reference Document 5.2.1',
  version: '5.2.1',
  license: 'CC-BY-4.0',
  licenseUrl: 'https://creativecommons.org/licenses/by/4.0/legalcode',
  sourceUrl: 'https://example.test/srd',
  attribution: 'This work includes material from the System Reference Document 5.2.1 ("SRD 5.2.1")…',
  changes: 'Reformatted into structured data.',
  importedAt: '2026-11-01T00:00:00Z',
};
const OVERVIEW = { sources: [SOURCE], kinds: [{ kind: 'spell', count: 339 }] };
const BLESS = {
  kind: 'spell',
  slug: 'bless',
  name: 'Bless',
  detail: 'Level 1 Enchantment',
  body: 'You bless up to three creatures within range. Whenever a target makes an attack roll or a saving throw before the spell ends, the target adds 1d4.',
  data: { level: 1, school: 'enchantment', concentration: true },
  source: SOURCE,
};

describe('lookup_rule', () => {
  test('is read-only and served remotely', () => {
    assert.equal(tool('lookup_rule').annotations.readOnlyHint, true);
    assert.ok(isRemoteSafe('lookup_rule'));
  });

  test('get: Bless with its prose, its data and its attribution', async () => {
    const sent = stub({ 'GET /rules/spell/bless': BLESS });
    const result = await run('lookup_rule', { action: 'get', kind: 'spell', slug: 'bless' });

    assert.equal(sent[0].path, '/api/v1/rules/spell/bless');
    assert.match(result.body, /adds 1d4/);
    assert.equal(result.data.level, 1);
    assert.equal(result.source.attribution, SOURCE.attribution);
    assert.equal(result.source.changes, SOURCE.changes);
    assert.equal(result.source.license, 'CC-BY-4.0');
  });

  test('search: across kinds, with the sources to credit beside the hits', async () => {
    const sent = stub({
      'GET /rules/search': { items: [{ kind: 'spell', slug: 'bless', name: 'Bless', excerpt: 'You bless up to three…' }] },
      'GET /rules': OVERVIEW,
    });
    const result = await run('lookup_rule', { action: 'search', q: ' bless ' });

    const req = sent.find((r) => r.path.endsWith('/rules/search'));
    assert.equal(req.query.get('q'), 'bless');
    assert.equal(req.query.get('kind'), null, 'no kinds means every kind');
    assert.equal(result.items[0].slug, 'bless');
    assert.deepEqual(result.sources, [SOURCE]);
  });

  test('search: narrowed to kinds, sent as one comma-separated parameter', async () => {
    const sent = stub({ 'GET /rules/search': { items: [] }, 'GET /rules': OVERVIEW });
    await run('lookup_rule', { action: 'search', q: 'thug', kinds: ['monster', 'spell'] });
    const req = sent.find((r) => r.path.endsWith('/rules/search'));
    assert.deepEqual(req.query.getAll('kind'), ['monster,spell']);
  });

  test('search: refuses a one-character query and an unknown kind without a request', async () => {
    const sent = stub({});
    await assert.rejects(() => run('lookup_rule', { action: 'search', q: 'b' }), (err) => err.code === Code.REQUEST_FAILED);
    await assert.rejects(
      () => run('lookup_rule', { action: 'search', q: 'bless', kinds: ['spells'] }),
      (err) => err.code === Code.REQUEST_FAILED && err.detail.allowed.includes('spell')
    );
    assert.equal(sent.length, 0);
  });

  test('list: one kind, its paging and filters, with the sources', async () => {
    const sent = stub({
      'GET /rules/spell': { items: [{ kind: 'spell', slug: 'bless', name: 'Bless', detail: 'Level 1 Enchantment' }], hasMore: true, total: 30 },
      'GET /rules': OVERVIEW,
    });
    const result = await run('lookup_rule', { action: 'list', kind: 'spell', class: 'cleric', level: 1, limit: 1 });

    const req = sent.find((r) => r.path.endsWith('/rules/spell'));
    assert.equal(req.query.get('class'), 'cleric');
    assert.equal(req.query.get('level'), '1');
    assert.equal(req.query.get('limit'), '1');
    assert.deepEqual(result, {
      kind: 'spell',
      items: [{ kind: 'spell', slug: 'bless', name: 'Bless', detail: 'Level 1 Enchantment' }],
      hasMore: true,
      total: 30,
      sources: [SOURCE],
    });
  });

  test('list: needs a kind', async () => {
    stub({});
    await assert.rejects(() => run('lookup_rule', { action: 'list' }), (err) => err.code === Code.REQUEST_FAILED);
  });

  for (const [action, args] of [
    ['get', { kind: 'spell', slug: 'bless' }],
    ['search', { q: 'bless' }],
    ['list', { kind: 'spell' }],
  ]) {
    test(`${action}: a 503 is RULES_UNAVAILABLE, never an empty result`, async () => {
      stub({ 'GET /rules/search': { fail: 503 }, 'GET /rules/spell/bless': { fail: 503 }, 'GET /rules/spell': { fail: 503 }, 'GET /rules': { fail: 503 } });
      await assert.rejects(
        () => run('lookup_rule', { action, ...args }),
        (err) => {
          assert.equal(err.code, Code.RULES_UNAVAILABLE);
          assert.notEqual(err.code, Code.SEARCH_UNAVAILABLE);
          assert.match(err.message, /not loaded/);
          return true;
        }
      );
    });
  }

  test('get: an unknown slug is NOT_FOUND, naming what missed, with near names', async () => {
    const sent = stub({
      'GET /rules/search': { items: [{ kind: 'monster', slug: 'thug', name: 'Thug', detail: 'CR 1/2 Medium Humanoid' }] },
    });
    await assert.rejects(
      () => run('lookup_rule', { action: 'get', kind: 'monster', slug: 'thugg' }),
      (err) => {
        assert.equal(err.code, Code.NOT_FOUND);
        assert.equal(err.detail.kind, 'monster');
        assert.equal(err.detail.slug, 'thugg');
        assert.deepEqual(err.detail.suggestions, [{ kind: 'monster', slug: 'thug', name: 'Thug' }]);
        return true;
      }
    );
    const near = sent.find((r) => r.path.endsWith('/rules/search'));
    assert.equal(near.query.get('kind'), 'monster');
  });
});
