/**
 * The Party in the connector (ezquill E:77, T:1016): seated characters with
 * the AC, hit points and passive Perception the sheet page shows, one seat's
 * whole sheet, the caller's library, and the GM's writes (characters, seats,
 * hit points, choices), every number from @ezquill/rpg-5e.
 */
import { test, describe, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import { deriveSheet } from '@ezquill/rpg-5e/derive';
import { resolveFactsWith } from '@ezquill/rpg-5e/resolve-facts';
import { emptySheet, readSheet } from '@ezquill/rpg-5e/sheet';
import { takeDamage, withPlay } from '@ezquill/rpg-5e/play';
import { withEdits } from '@ezquill/rpg-5e/sheet-edit';
import { describeUnresolved } from '@ezquill/rpg-5e/format';

import { TOOLS } from '../src/tools/index.js';
import { withRequest } from '../src/lib/request-context.js';
import { Code } from '../src/lib/errors.js';

const tool = (name) => TOOLS.find((t) => t.name === name);
const run = (name, args) => withRequest({ token: 't' }, () => tool(name).handler(args));

/**
 * Records every request. Routes are `METHOD /path-suffix`, tried in order, so
 * a more specific suffix goes first; a pattern ending in `*` matches anywhere
 * in the path. `{ fail, body }` answers that status.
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
      const hit = suffix.endsWith('*') ? u.pathname.includes(suffix.slice(0, -1)) : u.pathname.endsWith(suffix);
      if (m === method && hit) {
        const value = typeof respond === 'function' ? respond(body, u) : respond;
        if (value?.fail) {
          return {
            ok: false,
            status: value.fail,
            statusText: 'Bad',
            headers: { get: () => null },
            json: async () => value.body ?? { error: { message: 'nope' } },
          };
        }
        return { ok: true, status: 200, json: async () => value };
      }
    }
    return { ok: false, status: 404, statusText: 'Not Found', headers: { get: () => null }, json: async () => ({ error: { message: 'no route' } }) };
  };
  return sent;
}

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

// ---------------------------------------------------------------------------
// Rules entries shaped as cmd/rules-import shapes them.
// ---------------------------------------------------------------------------

const RULES = {
  'class/fighter': { slug: 'fighter', name: 'Fighter', data: { hitDie: 'd10', casterType: 'NONE', savingThrows: ['str', 'con'] } },
  'subclass/champion': { slug: 'champion', name: 'Champion', data: {} },
  'background/soldier': { slug: 'soldier', name: 'Soldier', data: {} },
  'species/dwarf': {
    slug: 'dwarf',
    name: 'Dwarf',
    data: { traits: [{ type: 'SIZE', desc: 'Medium (about 4–5 feet tall)' }, { type: 'SPEED', desc: '30 feet' }] },
  },
  'equipment/chain-mail': {
    slug: 'chain-mail',
    name: 'Chain Mail',
    data: { weight: 55, armor: { acBase: 16, acAddDexmod: false, strengthScoreRequired: 13, grantsStealthDisadvantage: true } },
  },
  'equipment/shield': { slug: 'shield', name: 'Shield', data: { weight: 6, armor: { acBase: 2, acAddDexmod: false } } },
  'equipment/longsword': { slug: 'longsword', name: 'Longsword', data: { weight: 3 } },
};

/** Every rules route answers from RULES, else 404 (an unknown slug). */
const rulesRoutes = (override = {}) => ({
  'GET /rules/*': (_b, u) => {
    const key = u.pathname.replace(/^.*\/rules\//, '');
    if (key in override) return override[key];
    return RULES[key] ?? { fail: 404 };
  },
});

/** Maren: a level 3 dwarf Champion in chain mail and a shield. Built with the package. */
function marenSheet() {
  const sheet = emptySheet();
  sheet.baseScores = { str: 16, dex: 10, con: 14, int: 8, wis: 12, cha: 10 };
  sheet.classes = [
    { class: { source: 'rules', id: 'fighter' }, subclass: { source: 'rules', id: 'champion' }, level: 3, hitPointRolls: [null, null] },
  ];
  sheet.species = { source: 'rules', id: 'dwarf' };
  sheet.background = { source: 'rules', id: 'soldier' };
  sheet.skillProficiencies = ['athletics', 'perception'];
  sheet.equipment = [
    { item: { source: 'rules', id: 'chain-mail' }, quantity: 1, equipped: true, attuned: false },
    { item: { source: 'rules', id: 'shield' }, quantity: 1, equipped: true, attuned: false },
  ];
  // A key a newer client wrote: every write must keep it.
  return { ...sheet, futureKey: { keep: true } };
}

function brannSheet() {
  const sheet = emptySheet();
  sheet.classes = [{ class: { source: 'rules', id: 'fighter' }, level: 1, hitPointRolls: [] }];
  return sheet;
}

const seat = (id, name, sheet, extra = {}) => ({
  id,
  projectId: 'p1',
  character: { id: `c-${id}`, name, kind: 'character', worldId: 'lib1' },
  sheet,
  sheetVersion: 3,
  status: 'active',
  joinedAt: '2026-11-01T00:00:00Z',
  updatedAt: '2026-11-01T00:00:00Z',
  ...extra,
});

const MAREN = seat('s1', 'Maren', marenSheet());
const BRANN = seat('s2', 'Brann', brannSheet(), { status: 'retired' });

/** What the app's sheet page shows for a sheet: the package's numbers over the same facts. */
async function pageNumbers(stored) {
  const sheet = readSheet(stored);
  const fetchEntry = async (kind, slug) => RULES[`${kind}/${slug}`];
  const { facts } = await resolveFactsWith(sheet, fetchEntry);
  return deriveSheet(sheet, facts);
}

/** A seat PATCH that stores what it was sent, a version later. */
const patchStores = (base) => (body) => ({
  ...base,
  ...(body.sheet ? { sheet: body.sheet, sheetVersion: base.sheetVersion + 1 } : {}),
  ...(body.status ? { status: body.status } : {}),
});

const noMakeBase = (sent) => assert.ok(!sent.some((r) => r.path.endsWith('/make-base')), 'make-base is only its own action');

describe('get_party — the Party', () => {
  test('lists each seat with the AC, HP and passive Perception the sheet page derives', async () => {
    stub({ 'GET /projects/p1/seats': { items: [MAREN, BRANN] }, ...rulesRoutes() });
    const { party } = await run('get_party', { projectId: 'p1' });

    assert.deepEqual(party.map((s) => [s.name, s.status]), [['Maren', 'active'], ['Brann', 'retired']]);
    const maren = party[0];
    const page = await pageNumbers(MAREN.sheet);
    assert.deepEqual(maren.numbers, {
      armorClass: page.armorClass.value,
      hitPoints: page.hitPoints,
      passivePerception: page.passivePerception,
      unresolved: page.unresolved.map(describeUnresolved),
    });
    // And those are the numbers a 5e-compatible table expects: chain mail 16
    // + shield 2; d10 + 2 at level 1, then 6 + 2 twice, + 3 Dwarven
    // Toughness; 10 + 1 Wis + 2 prof.
    assert.equal(maren.numbers.armorClass, 18);
    assert.deepEqual(maren.numbers.hitPoints, { max: 31, current: 31, temp: 0 });
    assert.equal(maren.numbers.passivePerception, 13);
    assert.equal(maren.summary, 'Dwarf · Fighter 3 (Champion) · Soldier');
    assert.equal(maren.level, 3);
    assert.equal(maren.sheetVersion, 3);
    assert.equal(maren.seatId, 's1');
  });

  test('a ref that resolves to nothing is reported as unresolved, as the page reports it', async () => {
    const sheet = marenSheet();
    sheet.equipment = [{ item: { source: 'rules', id: 'mithral-plate' }, quantity: 1, equipped: true, attuned: false }];
    stub({ 'GET /projects/p1/seats': { items: [seat('s1', 'Maren', sheet)] }, ...rulesRoutes() });
    const { party } = await run('get_party', { projectId: 'p1' });
    const page = await pageNumbers(sheet);
    assert.equal(party[0].numbers.armorClass, page.armorClass.value);
    assert.ok(party[0].numbers.unresolved.includes('“Mithral Plate” (an item)'), party[0].numbers.unresolved.join());
    assert.ok(!party[0].numbers.unresolved.some((u) => u.includes('rules:')), 'no raw key reaches the reader');
  });

  test('rules not loaded (503): the party is returned, its numbers withheld, never invented', async () => {
    stub({ 'GET /projects/p1/seats': { items: [MAREN] }, 'GET /rules/*': { fail: 503 } });
    const { party } = await run('get_party', { projectId: 'p1' });
    assert.equal(party[0].name, 'Maren');
    assert.equal(party[0].numbers, null);
    assert.equal(party[0].numbersUnavailable, Code.RULES_UNAVAILABLE);
    // Names fall back to the slugs, as the Party card's do.
    assert.equal(party[0].summary, 'Dwarf · Fighter 3 (Champion) · Soldier');
  });

  test('homebrew magic items resolve through the campaign\'s entities', async () => {
    const sheet = marenSheet();
    sheet.equipment = [{ item: { source: 'entity', id: 'e-ring', kind: 'magic_item' }, quantity: 1, equipped: true, attuned: true }];
    const sent = stub({
      'GET /projects/p1/seats': { items: [seat('s1', 'Maren', sheet)] },
      'GET /projects/p1/entities': {
        entities: [{ id: 'e-ring', kind: 'magic_item', name: 'Tide Ring', profile: { authored: { weight: 0 } } }],
        hasMore: false,
      },
      ...rulesRoutes(),
    });
    const { party } = await run('get_party', { projectId: 'p1' });
    assert.ok(sent.some((r) => r.path === '/api/v1/projects/p1/entities'));
    assert.ok(!party[0].numbers.unresolved.includes('a homebrew entry (an item)'), 'the homebrew item resolved');
  });

  test('scope seat: the whole sheet, every number with parts that sum to it', async () => {
    stub({ 'GET /projects/p1/seats/s1': MAREN, ...rulesRoutes() });
    const out = await run('get_party', { projectId: 'p1', seatId: 's1' });
    const page = await pageNumbers(MAREN.sheet);
    assert.deepEqual(out.derived, page);
    const sum = (parts) => parts.reduce((n, p) => n + p.value, 0);
    assert.equal(sum(out.derived.armorClass.parts), out.derived.armorClass.value);
    assert.equal(sum(out.derived.breakdown.hitPointMax), out.derived.hitPoints.max);
    assert.equal(sum(out.derived.breakdown.passivePerception), out.derived.passivePerception);
    assert.equal(out.names['rules:chain-mail'], 'Chain Mail');
    assert.deepEqual(out.sheet, readSheet(MAREN.sheet));
  });

  test('scope seat with the rules down: the choices, and derived null with RULES_UNAVAILABLE', async () => {
    stub({ 'GET /projects/p1/seats/s1': MAREN, 'GET /rules/*': { fail: 503 } });
    const out = await run('get_party', { projectId: 'p1', scope: 'seat', seatId: 's1' });
    assert.equal(out.derived, null);
    assert.equal(out.numbersUnavailable, Code.RULES_UNAVAILABLE);
    assert.equal(out.sheet.classes[0].level, 3);
  });

  test('scope library: the caller\'s own characters, from /me/library at the API root', async () => {
    const sent = stub({
      'GET /me/library': { id: 'lib1', kind: 'library' },
      'GET /worlds/lib1/entities': {
        entities: [
          { id: 'c1', name: 'Maren', description: 'A tidewatch sergeant', metadata: { baseSheet: marenSheet() } },
          { id: 'c2', name: 'Unbuilt', metadata: {} },
        ],
        hasMore: false,
      },
    });
    const out = await run('get_party', { scope: 'library' });
    assert.equal(sent[0].path, '/me/library');
    assert.equal(sent[1].query.get('kind'), 'character');
    assert.deepEqual(out.characters[0].baseSheet, { level: 3, summary: 'Dwarf · Fighter 3 (Champion) · Soldier' });
    assert.equal(out.characters[1].baseSheet, null);
  });
});

describe('manage_party — hit points, through the package\'s play rules', () => {
  test('damage: withPlay over the sheet as stored, sent with the version it was read at', async () => {
    const sent = stub({
      'GET /projects/p1/seats/s1': MAREN,
      'PATCH /projects/p1/seats/s1': patchStores(MAREN),
      ...rulesRoutes(),
    });
    const out = await run('manage_party', { action: 'damage', projectId: 'p1', seatId: 's1', amount: 9 });

    const patch = sent.find((r) => r.method === 'PATCH');
    const page = await pageNumbers(MAREN.sheet);
    assert.deepEqual(patch.body, {
      sheet: withPlay(MAREN.sheet, takeDamage(readSheet(MAREN.sheet).play, 9, page.hitPoints.max)),
      ifSheetVersion: 3,
    });
    assert.deepEqual(patch.body.sheet.futureKey, { keep: true }, 'a key this client does not know is kept');
    // What the page then shows.
    assert.deepEqual(out.updated.numbers.hitPoints, { max: 31, current: 22, temp: 0 });
    assert.deepEqual(out.updated.numbers.hitPoints, (await pageNumbers(patch.body.sheet)).hitPoints);
    assert.equal(out.updated.sheetVersion, 4);
    noMakeBase(sent);
  });

  test('temporary hit points are spent first, and heal never passes the maximum', async () => {
    const withTemp = { ...MAREN, sheet: withPlay(MAREN.sheet, { ...readSheet(MAREN.sheet).play, damage: 5, tempHitPoints: 4 }) };
    let sent = stub({ 'GET /projects/p1/seats/s1': withTemp, 'PATCH /projects/p1/seats/s1': patchStores(withTemp), ...rulesRoutes() });
    let out = await run('manage_party', { action: 'damage', projectId: 'p1', seatId: 's1', amount: 6 });
    assert.equal(sent.find((r) => r.method === 'PATCH').body.sheet.play.tempHitPoints, 0);
    assert.equal(sent.find((r) => r.method === 'PATCH').body.sheet.play.damage, 7);

    sent = stub({ 'GET /projects/p1/seats/s1': withTemp, 'PATCH /projects/p1/seats/s1': patchStores(withTemp), ...rulesRoutes() });
    out = await run('manage_party', { action: 'heal', projectId: 'p1', seatId: 's1', amount: 50 });
    assert.equal(sent.find((r) => r.method === 'PATCH').body.sheet.play.damage, 0);
    assert.equal(out.updated.numbers.hitPoints.current, 31);

    sent = stub({ 'GET /projects/p1/seats/s1': withTemp, 'PATCH /projects/p1/seats/s1': patchStores(withTemp), ...rulesRoutes() });
    out = await run('manage_party', { action: 'temp_hp', projectId: 'p1', seatId: 's1', amount: 8 });
    const patch = sent.find((r) => r.method === 'PATCH');
    assert.equal(patch.body.sheet.play.tempHitPoints, 8, 'temp HP replaces, never stacks');
    assert.equal(patch.body.ifSheetVersion, 3);
  });

  test('damage with the rules down is RULES_UNAVAILABLE, and nothing is written', async () => {
    const sent = stub({ 'GET /projects/p1/seats/s1': MAREN, 'GET /rules/*': { fail: 503 } });
    await assert.rejects(run('manage_party', { action: 'damage', projectId: 'p1', seatId: 's1', amount: 9 }), (err) => {
      assert.equal(err.code, Code.RULES_UNAVAILABLE);
      return true;
    });
    assert.ok(!sent.some((r) => r.method === 'PATCH'));
  });

  test('a stale sheet is STALE_SHEET with the current version, and is never retried', async () => {
    const sent = stub({
      'GET /projects/p1/seats/s1': MAREN,
      'PATCH /projects/p1/seats/s1': {
        fail: 409,
        body: { error: { code: 'conflict', message: 'sheet is at version 7', details: { sheetVersion: 7 } } },
      },
      ...rulesRoutes(),
    });
    await assert.rejects(run('manage_party', { action: 'damage', projectId: 'p1', seatId: 's1', amount: 9 }), (err) => {
      assert.equal(err.code, Code.STALE_SHEET);
      assert.equal(err.detail.sheetVersion, 7);
      assert.equal(err.detail.sentVersion, 3);
      return true;
    });
    assert.equal(sent.filter((r) => r.method === 'PATCH').length, 1, 'one write, no replay');
    assert.equal(sent.filter((r) => r.path.endsWith('/seats/s1') && r.method === 'GET').length, 1, 'no re-read either');
  });

  test('an amount must be a whole number, 0 or more', async () => {
    stub({});
    await assert.rejects(run('manage_party', { action: 'damage', projectId: 'p1', seatId: 's1', amount: -2 }), {
      code: Code.REQUEST_FAILED,
    });
  });
});

describe('manage_party — choices, never numbers', () => {
  test('edit_sheet writes withEdits over the stored sheet, keeping play and unknown keys', async () => {
    const hurt = { ...MAREN, sheet: withPlay(MAREN.sheet, { ...readSheet(MAREN.sheet).play, damage: 4 }) };
    const sent = stub({ 'GET /projects/p1/seats/s1': hurt, 'PATCH /projects/p1/seats/s1': patchStores(hurt), ...rulesRoutes() });
    const out = await run('manage_party', {
      action: 'edit_sheet',
      projectId: 'p1',
      seatId: 's1',
      changes: {
        baseScores: { wis: 14 },
        adjustments: [{ target: 'ac', value: 1, note: 'Ring of Protection' }],
      },
    });
    const patch = sent.find((r) => r.method === 'PATCH');
    const edited = { ...readSheet(hurt.sheet), baseScores: { ...readSheet(hurt.sheet).baseScores, wis: 14 }, adjustments: [{ target: 'ac', value: 1, note: 'Ring of Protection' }] };
    assert.deepEqual(patch.body, { sheet: withEdits(hurt.sheet, edited), ifSheetVersion: 3 });
    assert.equal(patch.body.sheet.play.damage, 4, 'play is not Edit\'s');
    assert.deepEqual(patch.body.sheet.futureKey, { keep: true });
    assert.equal(out.updated.numbers.armorClass, 19);
    assert.equal(out.updated.numbers.passivePerception, 14);
    noMakeBase(sent);
  });

  test('refused when editProblems says so, and nothing is written', async () => {
    const sent = stub({ 'GET /projects/p1/seats/s1': MAREN, ...rulesRoutes() });
    await assert.rejects(
      run('manage_party', { action: 'edit_sheet', projectId: 'p1', seatId: 's1', changes: { skillExpertise: ['stealth'] } }),
      (err) => {
        assert.equal(err.code, Code.INVALID_SHEET);
        assert.ok(err.detail.problems.some((p) => /Expertise/.test(p)));
        return true;
      }
    );
    await assert.rejects(
      run('manage_party', { action: 'edit_sheet', projectId: 'p1', seatId: 's1', changes: { adjustments: [{ target: 'ac', value: 2, note: '' }] } }),
      { code: Code.INVALID_SHEET }
    );
    assert.ok(!sent.some((r) => r.method === 'PATCH'));
  });

  test('a derived number, a class or play cannot be edited', async () => {
    const sent = stub({});
    await assert.rejects(
      run('manage_party', { action: 'edit_sheet', projectId: 'p1', seatId: 's1', changes: { armorClass: 20, classes: [] } }),
      (err) => {
        assert.equal(err.code, Code.INVALID_SHEET);
        assert.deepEqual(err.detail.notEditable, ['armorClass', 'classes']);
        return true;
      }
    );
    assert.equal(sent.length, 0);
  });

  test('a field the sheet reader would not keep is refused, saying what it would read', async () => {
    const sent = stub({ 'GET /projects/p1/seats/s1': MAREN, ...rulesRoutes() });
    await assert.rejects(
      run('manage_party', { action: 'edit_sheet', projectId: 'p1', seatId: 's1', changes: { skillProficiencies: ['athletics', 'flying'] } }),
      (err) => {
        assert.equal(err.code, Code.INVALID_SHEET);
        assert.deepEqual(err.detail.fields.skillProficiencies, ['athletics']);
        return true;
      }
    );
    assert.ok(!sent.some((r) => r.method === 'PATCH'));
  });

  test('an equipment ref that resolves to nothing is refused, never stored', async () => {
    const sent = stub({ 'GET /projects/p1/seats/s1': MAREN, ...rulesRoutes() });
    const equipment = [
      ...readSheet(MAREN.sheet).equipment,
      { item: { source: 'rules', id: 'vorpal-longsword' }, quantity: 1, equipped: false, attuned: false },
    ];
    await assert.rejects(
      run('manage_party', { action: 'edit_sheet', projectId: 'p1', seatId: 's1', changes: { equipment } }),
      (err) => {
        assert.equal(err.code, Code.INVALID_SHEET);
        assert.deepEqual(err.detail.unknownRefs, ['item rules:vorpal-longsword']);
        return true;
      }
    );
    assert.ok(!sent.some((r) => r.method === 'PATCH'));
  });

  test('level_up: the package\'s level-up rules, written with withLevelUp against the version', async () => {
    const sent = stub({ 'GET /projects/p1/seats/s1': MAREN, 'PATCH /projects/p1/seats/s1': patchStores(MAREN), ...rulesRoutes() });
    // Fighter 4 is an ASI level: without one it is refused.
    await assert.rejects(
      run('manage_party', { action: 'level_up', projectId: 'p1', seatId: 's1', classSlug: 'fighter' }),
      (err) => {
        assert.equal(err.code, Code.INVALID_SHEET);
        assert.ok(err.detail.problems.length > 0);
        return true;
      }
    );
    assert.ok(!sent.some((r) => r.method === 'PATCH'));

    const out = await run('manage_party', {
      action: 'level_up',
      projectId: 'p1',
      seatId: 's1',
      classSlug: 'fighter',
      asi: { kind: 'plusTwo', ability: 'con' },
    });
    const patch = sent.find((r) => r.method === 'PATCH');
    assert.equal(patch.body.ifSheetVersion, 3);
    assert.equal(patch.body.sheet.classes[0].level, 4);
    assert.deepEqual(patch.body.sheet.play, MAREN.sheet.play);
    assert.deepEqual(patch.body.sheet.futureKey, { keep: true });
    assert.equal(out.updated.level, 4);
    assert.deepEqual(out.updated.numbers.hitPoints, (await pageNumbers(patch.body.sheet)).hitPoints);
  });
});

describe('manage_party — characters and seats', () => {
  test('create_character: a base sheet that passes readSheet unchanged, in the caller\'s library', async () => {
    const sent = stub({
      'GET /me/library': { id: 'lib1' },
      'POST /worlds/lib1/entities': (body) => ({ id: 'c9', ...body }),
      ...rulesRoutes(),
    });
    const { futureKey, ...given } = marenSheet();
    void futureKey;
    const out = await run('manage_party', { action: 'create_character', name: 'Maren', sheet: given });
    const post = sent.find((r) => r.method === 'POST');
    assert.equal(post.path, '/api/v1/worlds/lib1/entities');
    assert.equal(post.body.kind, 'character');
    assert.deepEqual(readSheet(post.body.metadata.baseSheet), post.body.metadata.baseSheet);
    assert.ok(sent.some((r) => r.path === '/me/library'));
    assert.equal(out.created.characterId, 'c9');
    assert.equal(out.numbers.armorClass, 18);
  });

  test('create_character refuses a field the reader would change or drop', async () => {
    const sent = stub({ ...rulesRoutes() });
    await assert.rejects(
      run('manage_party', {
        action: 'create_character',
        name: 'Maren',
        // 2.5 reads as 2: a choice altered. armorClass is derived, never stored.
        sheet: { classes: [{ class: { source: 'rules', id: 'fighter' }, level: 2.5 }], armorClass: 18 },
      }),
      (err) => {
        assert.equal(err.code, Code.INVALID_SHEET);
        assert.deepEqual(err.detail.fields.classes, [{ class: { source: 'rules', id: 'fighter' }, level: 2, hitPointRolls: [] }]);
        assert.equal(err.detail.fields.armorClass, null);
        return true;
      }
    );
    assert.ok(!sent.some((r) => r.method === 'POST'));
  });

  test('create_character takes what the reader only fills in: a class with no hitPointRolls is the fixed value', async () => {
    // Found by the live run (E:82): the reader adds `hitPointRolls: []`, which
    // the first version read as a change and refused every class it was given.
    const sent = stub({
      'GET /me/library': { id: 'lib1' },
      'POST /worlds/lib1/entities': (body) => ({ id: 'c9', ...body }),
      ...rulesRoutes(),
    });
    const { futureKey, ...given } = marenSheet();
    void futureKey;
    const classes = given.classes.map(({ hitPointRolls, ...c }) => (void hitPointRolls, c));
    await run('manage_party', { action: 'create_character', name: 'Maren', sheet: { ...given, classes } });
    const post = sent.find((r) => r.method === 'POST');
    assert.deepEqual(post.body.metadata.baseSheet.classes, classes.map((c) => ({ ...c, hitPointRolls: [] })));
  });

  test('create_character refuses an invented class', async () => {
    const sent = stub({ ...rulesRoutes() });
    await assert.rejects(
      run('manage_party', {
        action: 'create_character',
        name: 'Maren',
        sheet: { classes: [{ class: { source: 'rules', id: 'gunslinger' }, level: 1, hitPointRolls: [] }] },
      }),
      { code: Code.INVALID_SHEET }
    );
    assert.ok(!sent.some((r) => r.method === 'POST'));
  });

  test('seat: from the base sheet, or from another seat\'s sheet', async () => {
    const sent = stub({ 'POST /projects/p1/seats': MAREN, ...rulesRoutes() });
    await run('manage_party', { action: 'seat', projectId: 'p1', characterId: 'c-s1' });
    await run('manage_party', { action: 'seat', projectId: 'p1', characterId: 'c-s1', copyFromSeat: 's-other' });
    const posts = sent.filter((r) => r.method === 'POST');
    assert.deepEqual(posts[0].body, { entityId: 'c-s1' });
    assert.deepEqual(posts[1].body, { entityId: 'c-s1', copyFromSeat: 's-other' });
  });

  test('a seat the API refuses with a conflict is REQUEST_FAILED, not a stale write', async () => {
    stub({ 'POST /projects/p1/seats': { fail: 409, body: { error: { message: 'Maren is already seated in this campaign' } } } });
    await assert.rejects(run('manage_party', { action: 'seat', projectId: 'p1', characterId: 'c-s1' }), (err) => {
      assert.equal(err.code, Code.REQUEST_FAILED);
      assert.match(err.message, /already seated/);
      return true;
    });
  });

  test('set_status retires or marks dead, with no sheet and no version', async () => {
    const sent = stub({ 'PATCH /projects/p1/seats/s1': patchStores(MAREN), ...rulesRoutes() });
    const out = await run('manage_party', { action: 'set_status', projectId: 'p1', seatId: 's1', status: 'dead' });
    assert.deepEqual(sent.find((r) => r.method === 'PATCH').body, { status: 'dead' });
    assert.equal(out.updated.status, 'dead');
  });

  test('make_base is its own action, and only it calls make-base', async () => {
    const sent = stub({ 'POST /projects/p1/seats/s1/make-base': { entityId: 'c-s1', baseSheet: marenSheet() } });
    const out = await run('manage_party', { action: 'make_base', projectId: 'p1', seatId: 's1' });
    assert.deepEqual(sent.map((r) => [r.method, r.path]), [['POST', '/api/v1/projects/p1/seats/s1/make-base']]);
    assert.equal(out.baseSheetReplaced.characterId, 'c-s1');
    assert.equal(out.baseSheetReplaced.level, 3);
  });
});

describe('get_party scope seat — unresolved in words', () => {
  test('the whole sheet says what it could not look up as the page does, not as a key', async () => {
    const sheet = marenSheet();
    sheet.equipment = [{ item: { source: 'rules', id: 'mithral-plate' }, quantity: 1, equipped: true, attuned: false }];
    stub({ 'GET /projects/p1/seats/s1': seat('s1', 'Maren', sheet), ...rulesRoutes() });
    const out = await run('get_party', { projectId: 'p1', scope: 'seat', seatId: 's1' });
    assert.ok(out.derived.unresolved.includes('“Mithral Plate” (an item)'), out.derived.unresolved.join());
    assert.ok(!out.derived.unresolved.some((u) => u.includes('rules:')));
  });
});
