/**
 * Campaigns in the connector (ezquill E:82, T:1013): creating a 5e-compatible
 * campaign with its shape and ruleset, and an encounter's combatants, terrain
 * and treasure, written only as the app's EncounterData and only with
 * creatures that exist.
 */
import { test, describe, afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { TOOLS } from '../src/tools/index.js';
import { withRequest } from '../src/lib/request-context.js';
import { Code } from '../src/lib/errors.js';
import { resetWritingTypes } from '../src/lib/writing-types.js';
import { formatChallengeRating, nextEncounter, normaliseEncounter } from '../src/lib/encounters.js';

const tool = (name) => TOOLS.find((t) => t.name === name);
const run = (name, args) => withRequest({ token: 't' }, () => tool(name).handler(args));

/** The campaign entry GET /writing-types serves (api writing-types.json). */
const REGISTRY = (() => {
  const leaf = (key, numbered) => ({ key, label: key, children: [], carriesProse: true, numbered });
  const encounter = leaf('encounter', true);
  const readAloud = leaf('read-aloud', false);
  const handout = leaf('handout', true);
  const scene = { key: 'scene', label: 'Scene', children: ['encounter', 'read-aloud', 'handout'], carriesProse: true, numbered: false };
  const chapter = { key: 'chapter', label: 'Chapter', children: ['scene'], carriesProse: false, numbered: true };
  const session = { key: 'session', label: 'Session', children: ['encounter', 'read-aloud', 'handout'], carriesProse: true, numbered: true };
  const v = (shape, levels, plantedLevels) => ({ shape, production: false, levels, plantedLevels });
  return {
    writingTypes: [
      {
        key: 'campaign',
        levels: [scene, encounter, readAloud, handout, session],
        plantedLevels: ['scene'],
        variants: [
          v('one-shot', [scene, encounter, readAloud, handout, session], ['scene']),
          v('adventure', [chapter, scene, encounter, readAloud, handout, session], ['chapter', 'scene']),
          v('sandbox', [session, encounter, readAloud, handout], ['session']),
        ],
      },
      { key: 'poetry', levels: [{ key: 'poem', label: 'Poem', children: [], carriesProse: true }], plantedLevels: ['poem'] },
    ],
  };
})();

/**
 * Records every request. Routes are `METHOD /path-suffix`, tried in order, so
 * a more specific suffix goes first. A value with `fail` answers that status.
 */
function stub(routes) {
  const sent = [];
  globalThis.fetch = async (url, init) => {
    const u = new URL(url);
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(init.body) : undefined;
    sent.push({ path: u.pathname, method, body });
    for (const [pattern, respond] of Object.entries(routes)) {
      const [m, suffix] = pattern.split(' ');
      if (m === method && u.pathname.endsWith(suffix)) {
        const value = typeof respond === 'function' ? respond(body) : respond;
        if (value?.fail) {
          return { ok: false, status: value.fail, statusText: 'Bad', json: async () => ({ error: { message: 'nope' } }) };
        }
        return { ok: true, status: 200, json: async () => value };
      }
    }
    return { ok: true, status: 200, json: async () => ({}) };
  };
  return sent;
}

const realFetch = globalThis.fetch;
beforeEach(() => resetWritingTypes());
afterEach(() => {
  globalThis.fetch = realFetch;
});

const campaign = { id: 'p1', title: 'Saltmarsh', writingType: 'campaign', shape: 'sandbox', ruleset: 'srd-5.2', status: 'planning' };

describe('create_project — a campaign', () => {
  test('needs a shape, and nothing is created without one', async () => {
    const sent = stub({ 'GET /writing-types': REGISTRY, 'POST /projects': campaign });
    await assert.rejects(
      () => run('create_project', { title: 'Saltmarsh', writingType: 'campaign' }),
      (err) => {
        assert.equal(err.code, Code.REQUEST_FAILED);
        assert.match(err.message, /one-shot, adventure, sandbox/);
        return true;
      }
    );
    assert.ok(!sent.some((r) => r.method === 'POST'));
  });

  test('a sandbox plants sessions with encounters under them, each writable', async () => {
    const sent = stub({
      'GET /writing-types': REGISTRY,
      'POST /projects': campaign,
      'POST /batch': (body) => ({ nodes: body.nodes }),
    });
    const result = await run('create_project', {
      title: 'Saltmarsh',
      writingType: 'campaign',
      shape: 'sandbox',
      structure: [{ nodeType: 'session', children: [{ nodeType: 'encounter' }, { title: 'The letter', nodeType: 'handout' }] }],
    });

    const post = sent.find((r) => r.method === 'POST' && r.path.endsWith('/projects'));
    assert.equal(post.body.shape, 'sandbox');
    assert.ok(!('production' in post.body), 'a campaign has no production switch');
    assert.ok(!('ruleset' in post.body), 'an unnamed ruleset is left to the API default');

    const nodes = sent.find((r) => r.path.endsWith('/nodes/batch')).body.nodes;
    assert.deepEqual(nodes.map((n) => n.nodeType), ['session', 'encounter', 'handout']);
    // Session and encounter are numbered levels, so they may be untitled.
    assert.equal(nodes[0].title, '');
    // Every campaign level carries prose: the GM's notes, the read-aloud text.
    for (const n of nodes) assert.deepEqual(n.content, { document: { type: 'doc', content: [] }, plainText: '' });
    assert.equal(result.project.ruleset, 'srd-5.2');
  });

  test('a level from another shape is refused before anything exists', async () => {
    const sent = stub({ 'GET /writing-types': REGISTRY, 'POST /projects': campaign });
    await assert.rejects(
      () => run('create_project', { title: 'S', writingType: 'campaign', shape: 'sandbox', structure: [{ title: 'Ch', nodeType: 'chapter' }] }),
      (err) => err.code === Code.UNKNOWN_NODE_TYPE
    );
    assert.ok(!sent.some((r) => r.method === 'POST'));
  });

  test('the ruleset is sent when named, and refused on a type that has none', async () => {
    const sent = stub({ 'GET /writing-types': REGISTRY, 'POST /projects': campaign });
    await run('create_project', { title: 'S', writingType: 'campaign', shape: 'one-shot', ruleset: 'srd-5.2' });
    assert.equal(sent.find((r) => r.method === 'POST').body.ruleset, 'srd-5.2');

    await assert.rejects(
      () => run('create_project', { title: 'P', writingType: 'poetry', ruleset: 'srd-5.2' }),
      (err) => /only a campaign/.test(err.message)
    );
    await assert.rejects(
      () => run('create_project', { title: 'S', writingType: 'campaign', shape: 'one-shot', ruleset: 'pf2e' }),
      (err) => /ruleset must be one of srd-5.2/.test(err.message)
    );
  });

  test('the schema names the shapes and the one ruleset', () => {
    const schema = tool('create_project').inputSchema;
    for (const shape of ['one-shot', 'adventure', 'sandbox']) assert.ok(schema.properties.shape.enum.includes(shape));
    assert.deepEqual(schema.properties.ruleset.enum, ['srd-5.2']);
    // DEC:253: the SRD and "5e-compatible", never a trademark.
    assert.doesNotMatch(JSON.stringify(schema) + tool('create_project').description, /D&D|Dungeons/);
  });
});

describe('encounter helpers', () => {
  test('a challenge rating is written the way a stat block writes it', () => {
    assert.equal(formatChallengeRating(0.125), '1/8');
    assert.equal(formatChallengeRating(0.25), '1/4');
    assert.equal(formatChallengeRating(0.5), '1/2');
    assert.equal(formatChallengeRating(17), '17');
    assert.equal(formatChallengeRating('1 / 4'), '1/4');
    assert.equal(formatChallengeRating('3'), '3');
    for (const bad of [undefined, null, -1, 1.5, 'tough', '']) assert.equal(formatChallengeRating(bad), undefined, String(bad));
  });

  test('a stored encounter is read leniently, as the app reads it', () => {
    const read = normaliseEncounter({
      combatants: [
        { ref: { source: 'rules', id: 'goblin-warrior' }, count: 3.7, name: 'Goblin Warrior', cr: '1/4' },
        { ref: { source: 'other', id: 'x' }, count: 1 },
        { name: 'no ref' },
        { ref: { source: 'entity', id: 'e9' } },
      ],
      terrain: 'Mud',
      treasure: 7,
      extra: 'dropped',
    });
    assert.deepEqual(read, {
      combatants: [
        { ref: { source: 'rules', id: 'goblin-warrior' }, count: 3, name: 'Goblin Warrior', cr: '1/4' },
        { ref: { source: 'entity', id: 'e9' }, count: 1 },
      ],
      terrain: 'Mud',
    });
    assert.deepEqual(normaliseEncounter('junk'), { combatants: [] });
  });

  test('an empty string clears a text field, and an omitted one is kept', () => {
    const current = { combatants: [], terrain: 'Mud', treasure: '10 gp' };
    assert.deepEqual(nextEncounter(current, { terrain: '', notes: 'Ambush' }), {
      combatants: [],
      treasure: '10 gp',
      notes: 'Ambush',
    });
  });
});

describe('manage_outline set_encounter', () => {
  const encounterNode = {
    id: 'e1',
    title: '',
    nodeType: 'encounter',
    parentId: 's1',
    metadata: {
      tags: ['ambush'],
      numbering: { exclude: true },
      encounter: { combatants: [], terrain: 'Mud flats' },
    },
  };
  const goblin = { kind: 'monster', slug: 'goblin-warrior', name: 'Goblin Warrior', data: { challengeRating: 0.25 } };
  const hag = { id: 'm1', kind: 'monster', name: 'Bog Hag', profile: { authored: { challengeRating: '5' } } };
  // Overrides win: a repeated key keeps its first position but takes the
  // later value, so the defaults are spread first.
  const routes = (overrides = {}) => ({
    'GET /rules/monster/goblin-warrior': goblin,
    'GET /entities/m1': hag,
    'GET /nodes/e1': encounterNode,
    'PATCH /nodes/e1': (body) => ({ ...encounterNode, metadata: body.metadata }),
    ...overrides,
  });

  test('resolves each combatant, merges repeats, and keeps the rest of metadata', async () => {
    const sent = stub(routes());
    const result = await run('manage_outline', {
      projectId: 'p1',
      action: 'set_encounter',
      nodeId: 'e1',
      combatants: [{ monster: 'goblin-warrior', count: 3 }, { entityId: 'm1' }, { monster: 'goblin-warrior' }],
      treasure: 'A silver bell',
    });

    const patch = sent.find((r) => r.method === 'PATCH');
    // nodes.metadata ASSIGNS: tags and numbering must ride along.
    assert.deepEqual(patch.body.metadata.tags, ['ambush']);
    assert.deepEqual(patch.body.metadata.numbering, { exclude: true });
    assert.deepEqual(patch.body.metadata.encounter, {
      combatants: [
        { ref: { source: 'rules', id: 'goblin-warrior' }, count: 4, name: 'Goblin Warrior', cr: '1/4' },
        { ref: { source: 'entity', id: 'm1' }, count: 1, name: 'Bog Hag', cr: '5' },
      ],
      terrain: 'Mud flats',
      treasure: 'A silver bell',
    });
    assert.equal(sent.filter((r) => r.path.endsWith('/rules/monster/goblin-warrior')).length, 1, 'looked up once');
    // 4 goblin warriors (CR 1/4, 50 XP) + the Bog Hag (CR 5, 1800 XP) against
    // the default party (nothing seated, no test party): 4 at level 1.
    assert.equal(result.encounter.rating.difficulty, 'beyond-high');
    assert.equal(result.encounter.rating.totalXp, 2000);
    assert.equal(result.encounter.rating.party.source, 'default');
    assert.deepEqual(result.encounter.combatants[0], { source: 'rules', id: 'goblin-warrior', name: 'Goblin Warrior', count: 4, cr: '1/4' });
  });

  test('a monster that does not exist is refused and nothing is written', async () => {
    const sent = stub(routes({ 'GET /rules/monster/bog-hag-matriarch': { fail: 404 } }));
    await assert.rejects(
      () => run('manage_outline', { projectId: 'p1', action: 'set_encounter', nodeId: 'e1', combatants: [{ monster: 'goblin-warrior' }, { monster: 'bog-hag-matriarch' }] }),
      (err) => {
        assert.equal(err.code, Code.UNKNOWN_COMBATANT);
        assert.equal(err.detail.id, 'bog-hag-matriarch');
        return true;
      }
    );
    assert.ok(!sent.some((r) => r.method === 'PATCH'));
  });

  test('rules not loaded is its own code, never a missing monster', async () => {
    const sent = stub(routes({ 'GET /rules/monster/goblin-warrior': { fail: 503 } }));
    await assert.rejects(
      () => run('manage_outline', { projectId: 'p1', action: 'set_encounter', nodeId: 'e1', combatants: [{ monster: 'goblin-warrior' }] }),
      (err) => err.code === Code.RULES_UNAVAILABLE
    );
    assert.ok(!sent.some((r) => r.method === 'PATCH'));
  });

  test('only a monster fights', async () => {
    stub(routes({ 'GET /entities/c1': { id: 'c1', kind: 'character', name: 'Maren' } }));
    await assert.rejects(
      () => run('manage_outline', { projectId: 'p1', action: 'set_encounter', nodeId: 'e1', combatants: [{ entityId: 'c1' }] }),
      (err) => err.code === Code.UNKNOWN_COMBATANT && /character, not a monster/.test(err.message)
    );
  });

  test('a combatant names exactly one source, with a whole count', async () => {
    stub(routes());
    for (const bad of [{}, { monster: 'goblin-warrior', entityId: 'm1' }, { monster: 'goblin-warrior', count: 0 }, { monster: 'goblin-warrior', count: 1.5 }]) {
      await assert.rejects(
        () => run('manage_outline', { projectId: 'p1', action: 'set_encounter', nodeId: 'e1', combatants: [bad] }),
        (err) => err.code === Code.REQUEST_FAILED,
        JSON.stringify(bad)
      );
    }
  });

  test('is refused on a node that is not an encounter', async () => {
    const sent = stub({ 'GET /nodes/s1': { id: 's1', nodeType: 'scene', metadata: {} } });
    await assert.rejects(
      () => run('manage_outline', { projectId: 'p1', action: 'set_encounter', nodeId: 's1', terrain: 'Mud' }),
      (err) => /not an encounter/.test(err.message)
    );
    assert.ok(!sent.some((r) => r.method === 'PATCH'));
  });

  test('leaves the combatants alone when only text is given', async () => {
    const withGoblins = {
      ...encounterNode,
      metadata: { encounter: { combatants: [{ ref: { source: 'rules', id: 'goblin-warrior' }, count: 2 }], terrain: 'Mud' } },
    };
    const sent = stub({ 'GET /nodes/e1': withGoblins, 'PATCH /nodes/e1': (body) => ({ ...withGoblins, ...body }) });
    await run('manage_outline', { projectId: 'p1', action: 'set_encounter', nodeId: 'e1', terrain: '' });
    const { encounter } = sent.find((r) => r.method === 'PATCH').body.metadata;
    assert.deepEqual(encounter, { combatants: [{ ref: { source: 'rules', id: 'goblin-warrior' }, count: 2 }] });
    assert.ok(!sent.some((r) => r.path.includes('/rules/')), 'nothing to resolve');
  });
});

describe('read_scene on an encounter', () => {
  test('returns its combatants, terrain and treasure, and no invented rating', async () => {
    const node = {
      id: 'e1',
      title: '',
      nodeType: 'encounter',
      ordinal: { display: 'Encounter 2', number: 2 },
      metadata: {
        encounter: {
          combatants: [{ ref: { source: 'rules', id: 'goblin-warrior' }, count: 4, name: 'Goblin Warrior', cr: '1/4' }],
          treasure: 'A silver bell',
        },
      },
    };
    stub({
      'GET /nodes/e1/entities': { cast: [] },
      'GET /nodes/e1': node,
      'GET /nodes': { nodes: [], hasMore: false },
    });
    const result = await run('read_scene', { projectId: 'p1', nodeId: 'e1' });
    assert.deepEqual(result.encounter.combatants, [
      { source: 'rules', id: 'goblin-warrior', name: 'Goblin Warrior', count: 4, cr: '1/4' },
    ]);
    assert.equal(result.encounter.treasure, 'A silver bell');
    // 200 XP against the default party's budgets (low 200, moderate 300, high 400).
    assert.deepEqual(result.encounter.rating, {
      difficulty: 'low',
      verdict: 'Low',
      totalXp: 200,
      unresolved: 0,
      budgets: { low: 200, moderate: 300, high: 400 },
      party: { source: 'default', description: '4 characters, level 1', measuredAgainst: 'the default party of 4 at level 1' },
    });
    assert.ok(!('ratingNote' in result.encounter));
    assert.equal(result.ordinal.display, 'Encounter 2');
  });

  const sheet = (...levels) => ({
    version: 1,
    classes: levels.map((level, i) => ({ class: { source: 'rules', id: i ? 'rogue' : 'fighter' }, level })),
  });
  const fight = (combatants) => ({
    id: 'e1',
    title: '',
    nodeType: 'encounter',
    metadata: { encounter: { combatants } },
  });
  const sceneRoutes = (node, extra) => ({
    'GET /nodes/e1/entities': { cast: [] },
    'GET /nodes/e1': node,
    'GET /nodes': { nodes: [], hasMore: false },
    ...extra,
  });

  test('measures against the seated party, and prices a homebrew monster from its entity', async () => {
    const sent = stub(
      sceneRoutes(
        fight([
          { ref: { source: 'rules', id: 'goblin-warrior' }, count: 4, name: 'Goblin Warrior', cr: '1/4' },
          // The hint says CR 5; the GM has since made her CR 1. The entity wins.
          { ref: { source: 'entity', id: 'm1' }, count: 1, name: 'Bog Hag', cr: '5' },
        ]),
        {
          'GET /entities/m1': { id: 'm1', kind: 'monster', name: 'Bog Hag', profile: { authored: { challengeRating: '1' } } },
          'GET /seats': {
            items: [
              { status: 'active', sheet: sheet(3) },
              { status: 'active', sheet: sheet(2, 1) },
              // Retired, and seated with no class yet: neither counts.
              { status: 'retired', sheet: sheet(10) },
              { status: 'active', sheet: sheet() },
            ],
          },
          // A test party the seated one replaces.
          'GET /projects/p1': { id: 'p1', metadata: { campaign: { testParty: { size: 6, level: 9 } } } },
        }
      )
    );
    const { encounter } = await run('read_scene', { projectId: 'p1', nodeId: 'e1' });
    // 200 + 200 XP against two level 3s: low 300, moderate 450, high 800.
    assert.equal(encounter.rating.totalXp, 400);
    assert.deepEqual(encounter.rating.budgets, { low: 300, moderate: 450, high: 800 });
    assert.equal(encounter.rating.difficulty, 'moderate');
    assert.equal(encounter.rating.party.source, 'seated');
    assert.equal(encounter.rating.party.description, '2 characters, level 3');
    assert.ok(!sent.some((r) => r.path.includes('/rules/')), 'an SRD line is priced from its hint, not looked up');
  });

  test('uses the GM\'s test party when nobody is seated', async () => {
    stub(
      sceneRoutes(fight([{ ref: { source: 'rules', id: 'goblin-warrior' }, count: 4, cr: '1/4' }]), {
        'GET /seats': { items: [] },
        'GET /projects/p1': { id: 'p1', metadata: { campaign: { testParty: { size: 4, level: 3 } } } },
      })
    );
    const { encounter } = await run('read_scene', { projectId: 'p1', nodeId: 'e1' });
    assert.equal(encounter.rating.party.source, 'test');
    // 200 XP is under half of the low budget (600): trivial.
    assert.equal(encounter.rating.difficulty, 'trivial');
  });

  test('a creature with no known XP is unresolved, never zero, and the verdict says "at least"', async () => {
    stub(
      sceneRoutes(
        fight([
          { ref: { source: 'rules', id: 'goblin-warrior' }, count: 6, cr: '1/4' },
          { ref: { source: 'entity', id: 'gone' }, count: 2, name: 'Deleted thing' },
        ]),
        { 'GET /entities/gone': { fail: 404 }, 'GET /seats': { items: [] } }
      )
    );
    const { encounter } = await run('read_scene', { projectId: 'p1', nodeId: 'e1' });
    assert.equal(encounter.rating.totalXp, 300);
    assert.equal(encounter.rating.unresolved, 2);
    assert.equal(encounter.rating.difficulty, 'moderate');
    assert.match(encounter.rating.verdict, /at least/);
  });

  test('no party that can be read means no rating, and says so', async () => {
    stub(
      sceneRoutes(fight([{ ref: { source: 'rules', id: 'goblin-warrior' }, count: 1, cr: '1/4' }]), {
        'GET /seats': { fail: 500 },
      })
    );
    const { encounter } = await run('read_scene', { projectId: 'p1', nodeId: 'e1' });
    assert.equal(encounter.rating, null);
    assert.match(encounter.ratingNote, /not rated/);
  });

  test('a scene carries no encounter key', async () => {
    stub({
      'GET /nodes/s1/entities': { cast: [] },
      'GET /nodes/s1': { id: 's1', nodeType: 'scene', title: 'Docks', metadata: { encounter: { combatants: [] } } },
      'GET /nodes': { nodes: [], hasMore: false },
    });
    const result = await run('read_scene', { projectId: 'p1', nodeId: 's1' });
    assert.ok(!('encounter' in result));
  });
});
