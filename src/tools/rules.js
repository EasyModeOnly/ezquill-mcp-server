/**
 * The 5e-compatible rules reference, read-only (ezquill T:1015): the SRD the
 * app's Rules panel shows, for an agent to cite rather than answer from memory.
 *
 *   GET /rules                     → { sources, kinds }
 *   GET /rules/search?q=&kind=&limit= → { items }   (q needs 2+ characters)
 *   GET /rules/{kind}?q=&limit=&offset=&class=&level= → { items, hasMore, total }
 *   GET /rules/{kind}/{slug}       → one entry: body, data, source
 *
 * # Attribution rides on every answer that carries SRD text
 *
 * The SRD is CC-BY 4.0, and the licence's notices are owed wherever its text is
 * shown. The app's panel prints each source's `attribution` and `changes`
 * verbatim beneath whatever is on screen; this tool does the same in data. An
 * entry carries its own `source` (the API's shape, untouched). A search or a
 * list does not, so it is answered beside the overview's `sources`, fetched in
 * parallel: a search hit's `excerpt` is SRD text, and a list is the SRD's
 * names, so neither goes out without them. The wording is the API's, which is
 * the licensor's statement as the importer stored it; none is written here.
 *
 * # A 503 is not an empty result
 *
 * The API answers 503 when no rules are loaded on the server. `call()` maps
 * every 503 to SEARCH_UNAVAILABLE, which names the wrong missing thing, so it
 * is caught here and said as RULES_UNAVAILABLE (as `resolveOne` in
 * lib/encounters.js does). An empty list there would be a claim about the
 * rules — "the SRD has no Bless" — from a server that has not looked.
 *
 * A 404 on `get` is NOT_FOUND with the kind and slug it was about, plus a few
 * near names from a search, so an agent that guessed a slug can correct it.
 * Never folded into the 503: "no such spell" and "no rules here" are different
 * answers to a GM.
 */
import { call } from '../lib/api.js';
import { Code, ToolError } from '../lib/errors.js';

/**
 * Every kind, in the order a reader browses them — the app's `RULES_KINDS`
 * (lib/services/rules.service.ts) and the Go `rules.Kinds`. Checked here rather
 * than left to the API, because an unknown kind on /rules/{kind} is a 404 that
 * would read as "no such entry".
 */
export const RULES_KINDS = [
  'rule',
  'condition',
  'class',
  'subclass',
  'species',
  'background',
  'feat',
  'spell',
  'monster',
  'equipment',
  'magic_item',
  'ability',
  'skill',
  'damage_type',
  'creature_type',
  'alignment',
  'weapon_property',
];

/** The API refuses a shorter search with a 400 (rules.MinQueryLength). */
const MIN_QUERY = 2;

export const tools = [
  {
    name: 'lookup_rule',
    description:
      'Look something up in the 5e-compatible rules reference (the SRD 5.2) — the same data the ' +
      'GM sees in ezQuill\'s Rules panel: spells, monsters, conditions, classes, feats, items and ' +
      'the core rules. action "search" finds entries by name and by text across every kind, or ' +
      'only `kinds`; "list" pages through one `kind` alphabetically (spells narrow by `class` and ' +
      '`level`); "get" returns one entry by `kind` and `slug` with its prose (`body`, markdown), ' +
      'its structured facts (`data`: a spell\'s level and components, a monster\'s challenge ' +
      'rating and stat block) and its `source`. Use it to answer a rules question rather than ' +
      'relying on memory, and quote `body`. The text is CC-BY 4.0: whenever you quote or ' +
      'summarise it, give the source\'s `attribution` and `changes` verbatim — an entry carries ' +
      'them in `source`, a search or list in `sources`. A server with no rules loaded answers ' +
      'RULES_UNAVAILABLE, which is not "no such rule".',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['search', 'list', 'get'] },
        q: {
          type: 'string',
          description:
            'search: the words to find (2+ characters), e.g. "bless" or "frightened". ' +
            'list: narrows to names containing it.',
        },
        kind: {
          type: 'string',
          enum: RULES_KINDS,
          description: 'list and get: the kind of entry.',
        },
        kinds: {
          type: 'array',
          items: { type: 'string', enum: RULES_KINDS },
          description: 'search only: narrow to these kinds. Omit to search every kind.',
        },
        slug: {
          type: 'string',
          description: 'get: the entry\'s slug, as a search or list returns it (e.g. "bless", "thug").',
        },
        class: { type: 'string', description: 'list spells only: one class\'s spell list, e.g. "cleric".' },
        level: { type: 'number', description: 'list spells only: one spell level, 0 for cantrips.' },
        limit: { type: 'number', description: 'search: default 20, max 50. list: default 50, max 200.' },
        offset: { type: 'number', description: 'list only.' },
      },
      required: ['action'],
    },
    annotations: { readOnlyHint: true },

    async handler(args) {
      const { action } = args;
      if (action === 'search') return search(args);
      if (action === 'list') return list(args);
      if (action === 'get') return get(args);
      throw new ToolError(Code.REQUEST_FAILED, 'action must be "search", "list" or "get".', { action });
    },
  },
];

async function search({ q, kinds, kind, limit }) {
  const query = String(q ?? '').trim();
  if (query.length < MIN_QUERY) {
    throw new ToolError(Code.REQUEST_FAILED, `search needs \`q\` of at least ${MIN_QUERY} characters.`, {
      field: 'q',
    });
  }
  // `kind` is accepted as a one-kind `kinds`, the mistake an agent makes after
  // a list call.
  const wanted = [...(Array.isArray(kinds) ? kinds : []), ...(kind ? [kind] : [])];
  for (const k of wanted) checkKind(k, 'kinds');
  const [body, sources] = await rulesRead(() =>
    Promise.all([
      call('/rules/search', {
        // One comma-separated parameter: the handler reads `kind` once and splits it.
        query: { q: query, kind: wanted.length ? [...new Set(wanted)].join(',') : undefined, limit },
      }),
      overviewSources(),
    ])
  );
  return { items: body?.items ?? [], sources };
}

async function list({ kind, q, limit, offset, class: klass, level }) {
  checkKind(kind, 'kind', true);
  const [page, sources] = await rulesRead(() =>
    Promise.all([
      call(`/rules/${encodeURIComponent(kind)}`, {
        query: { q: q?.trim() || undefined, limit, offset, class: klass, level },
      }),
      overviewSources(),
    ])
  );
  return {
    kind,
    items: page?.items ?? [],
    hasMore: page?.hasMore === true,
    total: page?.total ?? 0,
    sources,
  };
}

async function get({ kind, slug }) {
  checkKind(kind, 'kind', true);
  const wanted = String(slug ?? '').trim();
  if (!wanted) {
    throw new ToolError(Code.REQUEST_FAILED, 'get needs a `slug`; search or list to find one.', { field: 'slug' });
  }
  try {
    const entry = await rulesRead(() => call(`/rules/${encodeURIComponent(kind)}/${encodeURIComponent(wanted)}`));
    return { ...entry, data: entry?.data ?? {} };
  } catch (err) {
    if (err?.code !== Code.NOT_FOUND) throw err;
    throw new ToolError(
      Code.NOT_FOUND,
      `There is no ${kind} with the slug "${wanted}" in the rules reference. ` +
        'Search for it by name to find the slug.',
      { kind, slug: wanted, suggestions: await nearSlugs(kind, wanted) }
    );
  }
}

/**
 * A few entries of the same kind whose name is near the slug that missed, for
 * the NOT_FOUND detail. Best effort: a failure here leaves the 404 as it was.
 */
async function nearSlugs(kind, slug) {
  const q = slug.replace(/[-_]+/g, ' ').trim();
  if (q.length < MIN_QUERY) return [];
  try {
    const body = await call('/rules/search', { query: { q, kind, limit: 5 } });
    return (body?.items ?? []).map(({ kind: k, slug: s, name }) => ({ kind: k, slug: s, name }));
  } catch {
    return [];
  }
}

/** The overview's sources: whom to credit for a search or a list. */
async function overviewSources() {
  const overview = await call('/rules');
  return overview?.sources ?? [];
}

/**
 * Run a rules read, saying a 503 as RULES_UNAVAILABLE. Read off `detail.status`
 * rather than the code, because call() has already named it SEARCH_UNAVAILABLE.
 */
async function rulesRead(run) {
  try {
    return await run();
  } catch (err) {
    if (err?.detail?.status === 503) {
      throw new ToolError(
        Code.RULES_UNAVAILABLE,
        'The rules reference is not loaded on this ezQuill server, so nothing was looked up. ' +
          'This says nothing about whether the rule exists.',
        { status: 503 }
      );
    }
    throw err;
  }
}

function checkKind(kind, field, required = false) {
  if (kind === undefined || kind === null || kind === '') {
    if (!required) return;
    throw new ToolError(Code.REQUEST_FAILED, `\`${field}\` is required: one of ${RULES_KINDS.join(', ')}.`, {
      field,
    });
  }
  if (!RULES_KINDS.includes(kind)) {
    throw new ToolError(
      Code.REQUEST_FAILED,
      `"${kind}" is not a rules kind. Use one of ${RULES_KINDS.join(', ')}.`,
      { field, allowed: RULES_KINDS }
    );
  }
}
