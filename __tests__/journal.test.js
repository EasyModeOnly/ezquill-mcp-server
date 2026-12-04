/**
 * A campaign's Journal and propose-only reveals (ezquill T:994, DEC:255): the
 * DM's read of what the players were told, and a proposal that never shows
 * anything, never confirms, and never touches /play.
 */
import { test, describe, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import { TOOLS } from '../src/tools/index.js';
import { withRequest } from '../src/lib/request-context.js';
import { Code, ToolError } from '../src/lib/errors.js';

const tool = (name) => TOOLS.find((t) => t.name === name);
const run = (name, args) => withRequest({ token: 't' }, () => tool(name).handler(args));

/** The leak suite's sentinel: DM-only text that must not reach a proposal unasked. */
const SENTINEL = 'SENTINEL-DM-ONLY';

/**
 * Records every request. Routes are `METHOD /path-suffix`, tried in order, so
 * a more specific suffix goes first. A value with `fail` answers that status
 * with `code` as the API's error code.
 */
function stub(routes) {
  const sent = [];
  globalThis.fetch = async (url, init) => {
    const u = new URL(url);
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(init.body) : undefined;
    sent.push({ path: u.pathname, method, body, query: Object.fromEntries(u.searchParams) });
    for (const [pattern, respond] of Object.entries(routes)) {
      const [m, suffix] = pattern.split(' ');
      if (m === method && u.pathname.endsWith(suffix)) {
        const value = typeof respond === 'function' ? respond(body) : respond;
        if (value?.fail) {
          return {
            ok: false,
            status: value.fail,
            statusText: 'Bad',
            json: async () => ({ error: { code: value.code ?? 'forbidden', message: value.message ?? 'nope' } }),
          };
        }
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

const item = (key, value, layer = 'public') => ({ key, layer, value });

const REVEALS = [
  {
    id: 'r1', targetType: 'entity', targetId: 'mira', audience: 'party', status: 'shown',
    sessionNodeId: 's1', sessionTitle: 'Session 1', createdAt: '2026-11-01T00:00:00Z', revealedAt: '2026-11-01T00:00:00Z',
    fields: ['name'], note: '', content: { targetType: 'entity', items: [item('name', 'Mira Quell')] },
  },
  {
    // Told only a secret: no name in the snapshot, so the label is read live.
    id: 'r2', targetType: 'entity', targetId: 'mira', audience: 'player', playerId: 'u2', playerName: 'Ana',
    status: 'shown', sessionNodeId: 's2', sessionTitle: 'Session 2', createdAt: '2026-11-08T00:00:00Z',
    revealedAt: '2026-11-08T00:00:00Z', fields: ['secret.secret'], note: 'She whispered it.',
    content: { targetType: 'entity', items: [item('secret.secret', 'She rang the bell', 'secret')], note: 'She whispered it.' },
  },
  {
    id: 'r3', targetType: 'node', targetId: 'h1', audience: 'party', status: 'proposed',
    sessionNodeId: 's2', sessionTitle: 'Session 2', createdAt: '2026-11-09T00:00:00Z',
    fields: ['text'], note: '', content: { targetType: 'node', items: [item('text', 'The map shows a cave.')] },
  },
  {
    id: 'r4', targetType: 'event', targetId: 'ev1', audience: 'party', status: 'shown',
    createdAt: '2026-11-02T00:00:00Z', revealedAt: '2026-11-02T00:00:00Z', retractedAt: '2026-11-03T00:00:00Z',
    fields: ['when'], note: '', content: { targetType: 'event', items: [item('when', 'Midwinter')] },
  },
];

function journalRoutes() {
  return {
    'GET /reveals': { reveals: REVEALS },
    'GET /players': { players: [{ userId: 'u2', name: 'Ana' }] },
    'GET /entities/mira': { id: 'mira', name: 'Mira Quell' },
    'GET /nodes/h1': { id: 'h1', title: 'The harbour map' },
    'GET /timeline-events': { events: [{ id: 'ev1', data: { title: 'The bell rings' } }] },
  };
}

describe('get_journal', () => {
  test('groups by session, marks proposals pending and retractions, and lists the players', async () => {
    const sent = stub(journalRoutes());
    const out = await run('get_journal', { projectId: 'p1' });

    assert.deepEqual(out.counts, { shown: 2, proposed: 1, retracted: 1 });
    assert.match(out.pendingNote, /not been shown to anyone/);
    assert.deepEqual(out.groups.map((g) => g.session), ['Session 1', 'Session 2', 'Between sessions']);
    const s2 = out.groups[1].reveals;
    assert.deepEqual(s2.map((r) => r.id), ['r2', 'r3']);
    assert.equal(s2[1].status, 'proposed');
    assert.equal(s2[1].pending, 'not shown to anyone yet');
    assert.deepEqual(s2[0].audience, { player: 'Ana', playerId: 'u2' });
    assert.equal(s2[0].target.label, 'Mira Quell', 'a secret-only reveal is named from the entry');
    assert.equal(s2[1].target.label, 'The harbour map');
    assert.equal(out.groups[2].reveals[0].status, 'retracted');
    assert.equal(out.groups[2].reveals[0].target.label, 'The bell rings');
    assert.deepEqual(out.players, [{ id: 'u2', name: 'Ana' }]);

    // The DM's side only: nothing under /play, and nothing written.
    assert.ok(sent.every((r) => r.method === 'GET'));
    assert.ok(sent.every((r) => !/\/play(\/|$)/.test(r.path)));
  });

  test('groups by the person, place or thing, and passes the filters through', async () => {
    const sent = stub(journalRoutes());
    const out = await run('get_journal', { projectId: 'p1', groupBy: 'target', status: 'shown' });

    assert.deepEqual(
      out.groups.map((g) => [g.target.type, g.target.label, g.reveals.map((r) => r.id)]),
      [
        ['entity', 'Mira Quell', ['r1', 'r2']],
        ['node', 'The harbour map', ['r3']],
        ['event', 'The bell rings', ['r4']],
      ]
    );
    const list = sent.find((r) => r.path.endsWith('/reveals'));
    assert.equal(list.query.status, 'shown');
  });

  test('a failed label lookup falls back rather than failing the journal', async () => {
    stub({ ...journalRoutes(), 'GET /entities/mira': { fail: 404 }, 'GET /players': { fail: 500 } });
    const out = await run('get_journal', { projectId: 'p1', groupBy: 'target' });
    assert.equal(out.groups[0].target.label, 'Mira Quell', 'from the snapshot of r1');
    assert.deepEqual(out.players, []);
  });
});

const OPTIONS = [
  { key: 'name', layer: 'public', value: 'Mira Quell', default: true },
  { key: 'description', layer: 'public', value: 'Harbourmaster of Saltmere.', default: true },
  { key: 'secret.secret', layer: 'secret', value: `${SENTINEL} she rang the bell`, default: false },
];

/** Builds the snapshot the way the server does: from the keys sent. */
function proposeRoutes(overrides = {}) {
  return {
    'POST /reveals/preview': { options: OPTIONS, content: { targetType: 'entity', items: [] } },
    'POST /reveals': (body) => ({
      id: 'rv9',
      status: 'proposed',
      sessionTitle: 'Session 2',
      content: {
        targetType: 'entity',
        items: OPTIONS.filter((o) => body.fields.includes(o.key)).map((o) => item(o.key, o.value, o.layer)),
        ...(body.note ? { note: body.note } : {}),
      },
    }),
    ...overrides,
  };
}

describe('propose_reveal', () => {
  test('sends propose:true with the default keys, and never a secret unasked', async () => {
    const sent = stub(proposeRoutes());
    const out = await run('propose_reveal', {
      projectId: 'p1', action: 'propose', targetType: 'entity', targetId: 'mira', note: 'The harbourmaster greets you.',
    });

    const post = sent.find((r) => r.method === 'POST' && r.path.endsWith('/reveals'));
    assert.equal(post.body.propose, true);
    assert.equal(post.body.audience, 'party');
    assert.deepEqual(post.body.fields, ['name', 'description']);
    assert.ok(!JSON.stringify(post.body).includes(SENTINEL));
    assert.ok(!JSON.stringify(out.wouldRead).includes(SENTINEL), 'the audience-facing text carries no secret');
    assert.equal(out.includesSecrets, undefined);

    // It proposes and stops: no confirm, retract or discard, nothing under /play.
    for (const r of sent) {
      assert.ok(!/\/(confirm|retract)$/.test(r.path), `called ${r.path}`);
      assert.ok(!/\/play(\/|$)/.test(r.path), `called ${r.path}`);
      assert.notEqual(r.method, 'DELETE');
    }
  });

  test('the result says plainly that nothing has been shown, and where the DM confirms', async () => {
    stub(proposeRoutes());
    const out = await run('propose_reveal', {
      projectId: 'p1', action: 'propose', targetType: 'entity', targetId: 'mira', fields: ['name'],
    });
    assert.equal(out.proposed, 'rv9');
    assert.equal(out.status, 'proposed');
    assert.equal(out.shownToAnyone, false);
    assert.match(out.message, /Nothing has been shown to anyone yet/);
    assert.match(out.message, /confirms it in ezQuill/);
    assert.match(tool('propose_reveal').description, /never shows/);
  });

  test('a secret goes into a proposal only when the caller names it, and is flagged', async () => {
    const sent = stub(proposeRoutes());
    const out = await run('propose_reveal', {
      projectId: 'p1', action: 'propose', targetType: 'entity', targetId: 'mira',
      fields: ['name', 'secret.secret'], audience: 'player', playerId: 'u2', sessionId: 'between',
    });
    const post = sent.find((r) => r.method === 'POST' && r.path.endsWith('/reveals'));
    assert.deepEqual(post.body.fields, ['name', 'secret.secret']);
    assert.equal(post.body.playerId, 'u2');
    assert.equal(post.body.sessionNodeId, '', '"between" is between sessions');
    assert.deepEqual(out.includesSecrets, ['secret.secret']);
  });

  test('a key the entry does not hold is refused before anything is stored', async () => {
    const sent = stub(proposeRoutes());
    await assert.rejects(
      run('propose_reveal', { projectId: 'p1', action: 'propose', targetType: 'entity', targetId: 'mira', fields: ['secret.motive'] }),
      (err) => err instanceof ToolError && err.code === Code.REQUEST_FAILED && err.detail.offered.includes('name')
    );
    assert.ok(!sent.some((r) => r.method === 'POST' && r.path.endsWith('/reveals')));
  });

  test('options lists the keys with their layers and stores nothing', async () => {
    const sent = stub(proposeRoutes());
    const out = await run('propose_reveal', { projectId: 'p1', action: 'options', targetType: 'entity', targetId: 'mira' });
    assert.deepEqual(out.options.map((o) => [o.key, o.layer, o.ticksByDefault]), [
      ['name', 'public', true],
      ['description', 'public', true],
      ['secret.secret', 'secret', false],
    ]);
    assert.deepEqual(sent.map((r) => r.path.split('/').slice(-2).join('/')), ['reveals/preview']);
  });

  test("the API's propose-only refusal maps to PROPOSE_ONLY, saying nothing was shown", async () => {
    stub(proposeRoutes({ 'POST /reveals': { fail: 403, code: 'connector_propose_only' } }));
    await assert.rejects(
      run('propose_reveal', { projectId: 'p1', action: 'propose', targetType: 'entity', targetId: 'mira' }),
      (err) => err.code === Code.PROPOSE_ONLY && /Nothing was shown/.test(err.message) && err.detail.status === 403
    );
  });

  test('a role refusal stays FORBIDDEN_SCOPE and names who may propose', async () => {
    stub(proposeRoutes({ 'POST /reveals/preview': { fail: 403, code: 'forbidden' } }));
    await assert.rejects(
      run('propose_reveal', { projectId: 'p1', action: 'propose', targetType: 'entity', targetId: 'mira' }),
      (err) => err.code === Code.FORBIDDEN_SCOPE && /owner or an editor/.test(err.message)
    );
  });

  test('a 409 says the campaign moved and that nothing was shown', async () => {
    stub(proposeRoutes({ 'POST /reveals': { fail: 409, code: 'conflict' } }));
    await assert.rejects(
      run('propose_reveal', { projectId: 'p1', action: 'propose', targetType: 'entity', targetId: 'mira' }),
      (err) => err.code === Code.REQUEST_FAILED && /Nothing was shown/.test(err.message) && err.detail.status === 409
    );
  });

  test('a note names nothing; a player audience needs a player', async () => {
    stub(proposeRoutes());
    await assert.rejects(
      run('propose_reveal', { projectId: 'p1', action: 'propose', targetType: 'note', targetId: 'x', note: 'hi' }),
      /names nothing/
    );
    await assert.rejects(
      run('propose_reveal', { projectId: 'p1', action: 'propose', targetType: 'entity', targetId: 'mira', audience: 'player' }),
      /needs a playerId/
    );
  });
});
