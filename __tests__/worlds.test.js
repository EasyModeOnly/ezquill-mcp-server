/**
 * Worlds in the connector (ezquill E:76, T:1014): a setting campaigns share,
 * its entries (changed only with a role on the WORLD), attaching it to a
 * campaign, and one campaign's own record of an entry.
 */
import { test, describe, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import { TOOLS } from '../src/tools/index.js';
import { withRequest } from '../src/lib/request-context.js';
import { Code } from '../src/lib/errors.js';
import { withCampaignState, ownership, readInUse } from '../src/lib/worlds.js';

const tool = (name) => TOOLS.find((t) => t.name === name);
const run = (name, args) => withRequest({ token: 't' }, () => tool(name).handler(args));

/**
 * Records every request. Routes are `METHOD /path-suffix`, tried in order, so
 * a more specific suffix goes first. A value with `fail` answers that status,
 * with `error` as the API's error object.
 */
function stub(routes) {
  const sent = [];
  globalThis.fetch = async (url, init) => {
    const u = new URL(url);
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(init.body) : undefined;
    sent.push({ path: u.pathname, method, body, query: u.searchParams });
    for (const [pattern, respond] of Object.entries(routes)) {
      const [m, suffix] = pattern.split(' ');
      if (m === method && u.pathname.endsWith(suffix)) {
        const value = typeof respond === 'function' ? respond(body) : respond;
        if (value?.fail) {
          const error = value.error ?? { message: 'nope' };
          return { ok: false, status: value.fail, statusText: 'Bad', json: async () => ({ error }) };
        }
        if (value === null) return { ok: true, status: 204, json: async () => null };
        return { ok: true, status: 200, json: async () => value };
      }
    }
    return { ok: true, status: 200, json: async () => ({}) };
  };
  return sent;
}

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const fail = async (promise) => {
  try {
    await promise;
  } catch (err) {
    return err;
  }
  assert.fail('expected a refusal');
};

const saltmarsh = { id: 'w1', name: 'Saltmarsh Coast', kind: 'setting', role: 'owner', entityCount: 2, campaignCount: 1 };
const library = { id: 'lib', name: 'Your characters', kind: 'library', role: 'owner', entityCount: 4 };
const forbidden = { fail: 403, error: { code: 'forbidden', message: 'forbidden' } };

describe('get_world', () => {
  test('lists settings and leaves the character library out', async () => {
    stub({ 'GET /api/v1/worlds': { worlds: [saltmarsh, library] } });
    const out = await run('get_world', {});
    assert.deepEqual(out.worlds.map((w) => w.id), ['w1']);
    assert.equal(out.worlds[0].canEdit, true);
  });

  test("a campaign's attached worlds leave a library out too", async () => {
    const sent = stub({ 'GET /projects/p1/worlds': { worlds: [saltmarsh, library] } });
    const out = await run('get_world', { projectId: 'p1' });
    assert.deepEqual(out.worlds.map((w) => w.id), ['w1']);
    assert.equal(sent[0].path, '/api/v1/projects/p1/worlds');
  });

  test('one world reads its entries grouped by kind, by name', async () => {
    stub({
      'GET /worlds/w1/entities': {
        entities: [
          { id: 'e2', name: 'Tobin', kind: 'character', appearanceCount: 3 },
          { id: 'e3', name: 'The Gull', kind: 'location' },
          { id: 'e1', name: 'Ana', kind: 'character' },
        ],
        hasMore: false,
      },
      'GET /worlds/w1/projects': [{ id: 'p1', title: 'Saltmarsh', status: 'planning' }],
      'GET /worlds/w1': saltmarsh,
    });
    const out = await run('get_world', { worldId: 'w1' });
    assert.deepEqual(out.entries.character.map((e) => e.name), ['Ana', 'Tobin']);
    assert.deepEqual(out.entries.location.map((e) => e.id), ['e3']);
    assert.deepEqual(out.campaigns, [{ projectId: 'p1', title: 'Saltmarsh', status: 'planning' }]);
  });

  test('a library is refused by id, not read as a setting', async () => {
    stub({ 'GET /worlds/lib': library });
    const err = await fail(run('get_world', { worldId: 'lib' }));
    assert.equal(err.code, Code.REQUEST_FAILED);
  });

  test("one entry carries each campaign's status for it", async () => {
    stub({
      'GET /worlds/w1/entities/e2/campaigns': [
        { projectId: 'p1', title: 'A', status: 'dead', appearanceCount: 2 },
        { projectId: 'p2', title: 'B', status: null, appearanceCount: 0 },
      ],
      'GET /worlds/w1/entities/e2/relations': [],
      'GET /worlds/w1/entities/e2': { id: 'e2', name: 'Tobin', kind: 'character', profile: { authored: { role: 'smuggler' } } },
      'GET /worlds/w1': saltmarsh,
    });
    const out = await run('get_world', { worldId: 'w1', entityId: 'e2' });
    assert.equal(out.entity.profile.role, 'smuggler');
    assert.deepEqual(out.entity.campaigns.map((c) => c.status), ['dead', null]);
  });
});

describe('manage_world', () => {
  test('done when: attach a setting, add an NPC to the world, record her dead in one campaign', async () => {
    const sent = stub({
      'PUT /projects/p1/worlds/w1': null,
      'POST /worlds/w1/entities': (b) => ({ id: 'mira', worldId: 'w1', ...b }),
      'GET /projects/p1/entities/mira/state': null,
      'PUT /projects/p1/entities/mira/state': (b) => ({ ...b, updatedAt: '2026-12-04T00:00:00Z' }),
    });

    const attached = await run('manage_world', { action: 'attach', worldId: 'w1', projectId: 'p1' });
    assert.deepEqual(attached.attached, { projectId: 'p1', worldId: 'w1' });

    const npc = await run('manage_world', {
      action: 'create_entity', worldId: 'w1', kind: 'character', name: 'Mira', profile: { role: 'harbourmaster' },
    });
    assert.equal(npc.created.worldId, 'w1');
    const create = sent.find((r) => r.method === 'POST');
    // Authored namespace, and no `owner`: the API refuses one on a world.
    assert.deepEqual(create.body, { kind: 'character', name: 'Mira', profile: { authored: { role: 'harbourmaster' } } });

    const dead = await run('manage_entity', { action: 'set_state', projectId: 'p1', entityId: 'mira', state: { status: 'dead' } });
    assert.equal(dead.campaignState.status, 'dead');
    const put = sent.find((r) => r.method === 'PUT' && r.path.endsWith('/state'));
    assert.deepEqual(put.body, { status: 'dead', attitude: null, whereNow: null, notes: '' });
    // Only the campaign's record moved: nothing was written to the world's row.
    assert.equal(sent.filter((r) => r.method === 'PATCH').length, 0);
  });

  test('a campaign role is refused a world write, as ROLE_REQUIRED', async () => {
    stub({
      'POST /worlds/w1/entities': forbidden,
      'GET /worlds/w1': { ...saltmarsh, role: 'viewer' },
    });
    const err = await fail(run('manage_world', { action: 'create_entity', worldId: 'w1', kind: 'character', name: 'X' }));
    assert.equal(err.code, Code.ROLE_REQUIRED);
    assert.equal(err.detail.needs, 'world_editor');
    assert.equal(err.detail.role, 'viewer');
  });

  test('a 403 for an editor stays a scope refusal', async () => {
    stub({
      'DELETE /worlds/w1/entities/e1': forbidden,
      'GET /worlds/w1': { ...saltmarsh, role: 'editor' },
    });
    const err = await fail(run('manage_world', { action: 'delete_entity', worldId: 'w1', entityId: 'e1' }));
    assert.equal(err.code, Code.FORBIDDEN_SCOPE);
  });

  test("editing a world's entity through a campaign, without a world role, is ROLE_REQUIRED", async () => {
    stub({
      'PATCH /projects/p1/entities/e1': forbidden,
      'GET /projects/p1/entities/e1': { id: 'e1', worldId: 'w1', name: 'Tobin', kind: 'character', profile: {} },
      'GET /worlds/w1': { ...saltmarsh, role: 'viewer' },
    });
    const err = await fail(run('manage_entity', { action: 'update', projectId: 'p1', entityId: 'e1', profile: { age: 40 } }));
    assert.equal(err.code, Code.ROLE_REQUIRED);
    assert.equal(err.detail.worldId, 'w1');
  });

  test('attach by a collaborator is ROLE_REQUIRED (campaign owner)', async () => {
    stub({
      'PUT /projects/p1/worlds/w1': forbidden,
      'GET /projects/p1': { id: 'p1', title: 'Saltmarsh', author: 'owner-1' },
      'GET /me': { id: 'me-2' },
    });
    const err = await fail(run('manage_world', { action: 'attach', worldId: 'w1', projectId: 'p1' }));
    assert.equal(err.code, Code.ROLE_REQUIRED);
    assert.equal(err.detail.needs, 'campaign_owner');
  });

  test('a detach refused for links in use reports the scenes', async () => {
    stub({
      'DELETE /projects/p1/worlds/w1': {
        fail: 409,
        error: {
          code: 'conflict',
          message: 'this campaign still uses people, places or things from this world.',
          details: {
            inUse: [
              {
                entityId: 'e2', name: 'Tobin', kind: 'character',
                scenes: [{ nodeId: 'n1', title: 'The Wreck' }, { nodeId: 'n2', title: 'Night Market' }],
                links: 3, relations: 0, state: true, storyThreads: 0,
              },
            ],
          },
        },
      },
    });
    const err = await fail(run('manage_world', { action: 'detach', worldId: 'w1', projectId: 'p1' }));
    assert.equal(err.code, Code.WORLD_IN_USE);
    assert.deepEqual(err.detail.inUse[0].scenes.map((s) => s.title), ['The Wreck', 'Night Market']);
    assert.equal(err.detail.inUse[0].state, true);
    assert.match(err.message, /The Wreck/);
  });

  test("update_entity rebuilds the whole profile from the row read", async () => {
    const sent = stub({
      'PATCH /worlds/w1/entities/e1': (b) => ({ id: 'e1', name: 'Tobin', kind: 'character', ...b }),
      'GET /worlds/w1/entities/e1': {
        id: 'e1', name: 'Tobin', kind: 'character',
        profile: { arc: 'imported', authored: { role: 'smuggler', age: 40 } },
      },
    });
    await run('manage_world', { action: 'update_entity', worldId: 'w1', entityId: 'e1', profile: { age: 41 } });
    const patch = sent.find((r) => r.method === 'PATCH');
    assert.deepEqual(patch.body.profile, { arc: 'imported', authored: { role: 'smuggler', age: 41 } });
  });
});

describe("manage_entity set_state — a campaign's overlay", () => {
  test('rebuilds the whole record: unnamed fields keep their stored value', async () => {
    const sent = stub({
      'GET /projects/p1/entities/e1/state': {
        status: 'alive', attitude: 'hostile', whereNow: 'loc1', notes: 'Owes the party.', updatedAt: 'x',
      },
      'PUT /projects/p1/entities/e1/state': (b) => b,
    });
    await run('manage_entity', { action: 'set_state', projectId: 'p1', entityId: 'e1', state: { status: 'dead' } });
    const put = sent.find((r) => r.method === 'PUT');
    assert.deepEqual(put.body, { status: 'dead', attitude: 'hostile', whereNow: 'loc1', notes: 'Owes the party.' });
  });

  test('an empty string or null clears one field and only that one', () => {
    const current = { status: 'alive', attitude: 'friendly', notes: 'n' };
    assert.deepEqual(withCampaignState(current, { attitude: '' }), {
      status: 'alive', attitude: null, whereNow: null, notes: 'n',
    });
    assert.deepEqual(withCampaignState(current, { notes: null }), {
      status: 'alive', attitude: 'friendly', whereNow: null, notes: '',
    });
  });

  test('refuses a state with nothing in it', async () => {
    stub({});
    const err = await fail(run('manage_entity', { action: 'set_state', projectId: 'p1', entityId: 'e1', state: {} }));
    assert.equal(err.code, Code.REQUEST_FAILED);
  });
});

describe("a campaign's entities say whose they are", () => {
  test("list_entities labels the world's, the campaign's own and a seated player's", async () => {
    stub({
      'GET /projects/p1/entities': {
        entities: [
          { id: 'e1', name: 'Tobin', kind: 'character', worldId: 'w1', worldName: 'Saltmarsh Coast', campaignState: { status: 'dead' } },
          { id: 'e2', name: 'Captain Vey', kind: 'character', projectId: 'p1' },
          { id: 'e3', name: 'Rook', kind: 'character', worldId: 'lib' },
        ],
        hasMore: false,
      },
      'GET /projects/p1/worlds': { worlds: [saltmarsh] },
      'GET /projects/p1': { id: 'p1', metadata: {} },
    });
    const { entities } = await run('list_entities', { projectId: 'p1' });
    const by = Object.fromEntries(entities.map((e) => [e.id, e]));
    assert.equal(by.e1.owner, 'world');
    assert.equal(by.e1.worldName, 'Saltmarsh Coast');
    assert.deepEqual(by.e1.campaignState, { status: 'dead' });
    assert.equal(by.e2.owner, 'project');
    assert.equal(by.e2.campaignState, undefined);
    assert.equal(by.e3.owner, 'player');
  });

  test('a list with no world entities reads as before, with no owner field', async () => {
    stub({
      'GET /projects/p1/entities': { entities: [{ id: 'e2', name: 'Vey', kind: 'character' }], hasMore: false },
      'GET /projects/p1': { id: 'p1', metadata: {} },
    });
    const { entities } = await run('list_entities', { projectId: 'p1' });
    assert.equal('owner' in entities[0], false);
  });

  test('the owner filter reaches the API', async () => {
    const sent = stub({ 'GET /projects/p1/entities': { entities: [], hasMore: false } });
    await run('list_entities', { projectId: 'p1', owner: 'world' });
    assert.equal(sent.find((r) => r.path.endsWith('/entities')).query.get('owner'), 'world');
  });

  test("get_entity says a world's entity is the world's, whether you can edit it, and this campaign's record", async () => {
    stub({
      'GET /projects/p1/entities/e1/relations': { relations: [] },
      'GET /projects/p1/entities/e1/appearances': { appearances: [] },
      'GET /projects/p1/entities/e1': {
        id: 'e1', name: 'Tobin', kind: 'character', worldId: 'w1', worldName: 'Saltmarsh Coast',
        campaignState: { status: 'dead', notes: 'Drowned.', updatedAt: 't' },
      },
      'GET /projects/p1/worlds': { worlds: [{ ...saltmarsh, role: 'viewer' }] },
      'GET /projects/p1': { id: 'p1', metadata: {} },
    });
    const out = await run('get_entity', { projectId: 'p1', entityId: 'e1' });
    assert.equal(out.owner, 'world');
    assert.equal(out.canEdit, false);
    assert.equal(out.campaignState.status, 'dead');
  });
});

describe('helpers', () => {
  test('ownership falls back to world when the attached list is unknown', () => {
    assert.equal(ownership({ worldId: 'x' }, null).owner, 'world');
    assert.equal(ownership({ seriesId: 's' }, null).owner, 'series');
  });

  test('readInUse is null for a 409 that is not a detach refusal', () => {
    assert.equal(readInUse({ error: { code: 'conflict' } }), null);
  });
});
