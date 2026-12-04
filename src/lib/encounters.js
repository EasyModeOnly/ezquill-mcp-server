/**
 * A campaign's ENCOUNTER (ezquill epic #75): who fights, the terrain, the
 * treasure. It lives in the encounter node's `metadata.encounter`, beside the
 * node's document, which holds the game master's prose notes.
 *
 * # The stored shape is the app's, and nothing on the server checks it
 *
 * `EncounterData` in the ezQuill repo (`lib/rpg/5e/encounter.ts`):
 *
 *   { combatants: [{ ref: { source: 'rules' | 'entity', id }, count, name?, cr? }],
 *     terrain?, treasure?, notes? }
 *
 * `nodes.metadata` is an opaque JSONB blob the API accepts whole, so a wrong
 * field name is stored and simply never read. The app's own seed drifted
 * through exactly that hole for months. So this module writes nothing but
 * that shape.
 *
 * # A combatant must be something that exists
 *
 * The app lets a GM type a creature's name, and stores a ref slugged from it
 * that may resolve to nothing. An agent is the worst caller to give that
 * freedom: it will invent a "Bog Hag Matriarch" and price her from memory. So
 * here every combatant is RESOLVED before it is written: an SRD monster by its
 * rules slug, or one of the GM's homebrew monsters by entity id. What it
 * resolves to supplies the `name` and `cr` hints. The caller never states a
 * challenge rating, so no CR table lives in the connector.
 *
 * # The rating is derived at read time, from the shared rules package
 *
 * The difficulty is never stored: it depends on the party, which changes
 * whenever somebody joins, leaves or levels up. `rateEncounter` measures it
 * the way the app's Encounter tab does, with the same code: `@ezquill/rpg-5e`
 * (ezquill DEC:272), pinned at an exact version so the connector and the app
 * cannot disagree about the XP tables.
 */
import {
  assessEncounter,
  normaliseEncounter as normaliseForRating,
  xpForChallengeRating,
} from '@ezquill/rpg-5e/encounter';
import { homebrewChallengeRating } from '@ezquill/rpg-5e/homebrew';
import { campaignPartyOf, describeParty, partyLevelsOf, partyPhrase, ratingVerdict, seatedPartyOf } from '@ezquill/rpg-5e/party';
import { readSheet } from '@ezquill/rpg-5e/sheet';
import { call } from './api.js';
import { sheetLevel } from './party.js';
import { Code, ToolError } from './errors.js';

export const ENCOUNTER = 'encounter';

export const isEncounter = (node) => node?.nodeType === ENCOUNTER;

const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

const TEXT_FIELDS = ['terrain', 'treasure', 'notes'];

/** Floored, at least 1; a missing or junk count reads as 1, as the app's does. */
function normaliseCount(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 1;
  return Math.max(1, Math.floor(value));
}

/**
 * LENIENT read of whatever is in `metadata.encounter`, the app's
 * `normaliseEncounter` rule: a combatant without a valid ref is dropped (there
 * is nothing to say what it is), junk text fields are dropped, and anything
 * that is not an encounter reads as an empty one. Never throws.
 */
export function normaliseEncounter(value) {
  if (!isRecord(value)) return { combatants: [] };
  const combatants = [];
  for (const raw of Array.isArray(value.combatants) ? value.combatants : []) {
    const ref = raw?.ref;
    if (!isRecord(ref) || (ref.source !== 'rules' && ref.source !== 'entity')) continue;
    if (typeof ref.id !== 'string' || ref.id === '') continue;
    const combatant = { ref: { source: ref.source, id: ref.id }, count: normaliseCount(raw.count) };
    if (typeof raw.name === 'string') combatant.name = raw.name;
    if (typeof raw.cr === 'string' && raw.cr.trim()) combatant.cr = raw.cr.trim();
    combatants.push(combatant);
  }
  const out = { combatants };
  for (const key of TEXT_FIELDS) if (typeof value[key] === 'string') out[key] = value[key];
  return out;
}

/** The encounter stored on a node, normalised. */
export const encounterOf = (node) => normaliseEncounter(node?.metadata?.encounter);

/**
 * A challenge rating as a stat block writes it: 1/8, 1/4, 1/2, then whole
 * numbers. The API's `FormatCR`, and the form the app stores as a hint. A
 * FORMAT, not a table: which ratings exist and what they are worth stays in
 * the rules package. Undefined for anything that is not a rating.
 */
export function formatChallengeRating(value) {
  if (typeof value === 'string') {
    const text = value.trim();
    if (/^\d+\s*\/\s*\d+$/.test(text)) return text.replace(/\s+/g, '');
    if (!/^\d+(\.\d+)?$/.test(text)) return undefined;
    value = Number(text);
  }
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return undefined;
  if (value === 0.125) return '1/8';
  if (value === 0.25) return '1/4';
  if (value === 0.5) return '1/2';
  return Number.isInteger(value) ? String(value) : undefined;
}

/**
 * An encounter as a tool returns it: each combatant with where it comes from,
 * flat, so an agent does not have to unpack refs, and the rating
 * `rateEncounter` derived (null when the party could not be read).
 */
export function describeEncounter(encounter, rating = null) {
  return {
    combatants: encounter.combatants.map((c) => ({
      source: c.ref.source,
      // rules: the SRD monster's slug. entity: the homebrew monster's id.
      id: c.ref.id,
      ...(c.name ? { name: c.name } : {}),
      count: c.count,
      ...(c.cr ? { cr: c.cr } : {}),
    })),
    ...Object.fromEntries(TEXT_FIELDS.filter((k) => encounter[k] !== undefined).map((k) => [k, encounter[k]])),
    rating,
    ...(rating
      ? {}
      : {
          ratingNote:
            'The party could not be read, so this encounter is not rated. Do not work the ' +
            'difficulty out from memory; it is on the Encounter tab in ezQuill.',
        }),
  };
}

/**
 * The encounter's difficulty, measured against the campaign's party: the
 * characters seated (active seats, at their sheets' levels), else the GM's
 * test party, else the default party, and the result says which.
 *
 * A homebrew monster is priced from its entity as it is NOW (the stored `cr`
 * is only a hint, and a GM who edits the monster changes the fight); an SRD
 * monster from the hint written when it was resolved. A creature with
 * neither is counted in `unresolved`, never as 0 XP, and the verdict then
 * reads "at least".
 *
 * Returns null when the party cannot be read, rather than a rating against a
 * party that may not be the real one.
 */
export async function rateEncounter(projectId, encounter) {
  const pid = encodeURIComponent(projectId);
  const homebrewIds = [
    ...new Set(encounter.combatants.filter((c) => c.ref.source === 'entity').map((c) => c.ref.id)),
  ];
  let project;
  let seats;
  let monsters;
  try {
    [project, seats, monsters] = await Promise.all([
      call(`/projects/${pid}`),
      call(`/projects/${pid}/seats`),
      // One missing monster leaves its line on the hint; it does not sink
      // the whole rating.
      Promise.all(
        homebrewIds.map((id) => call(`/projects/${pid}/entities/${encodeURIComponent(id)}`).catch(() => null))
      ),
    ]);
  } catch {
    return null;
  }

  // A seat with no class yet has no level and is left out (seatedPartyOf).
  const levels = (Array.isArray(seats?.items) ? seats.items : [])
    .filter((seat) => seat?.status === 'active')
    .map((seat) => sheetLevel(readSheet(seat.sheet)));
  const party = seatedPartyOf(levels, campaignPartyOf(project?.metadata));

  const byId = new Map(monsters.filter(Boolean).map((m) => [m.id, m]));
  const resolveXp = (combatant) => {
    if (combatant.ref.source !== 'entity') return undefined;
    const monster = byId.get(combatant.ref.id);
    const cr = monster ? homebrewChallengeRating(monster) : undefined;
    return cr === undefined ? undefined : xpForChallengeRating(cr);
  };

  const assessment = assessEncounter(normaliseForRating(encounter), partyLevelsOf(party), resolveXp);
  return {
    // trivial | low | moderate | high | beyond-high, or null with no party.
    difficulty: assessment.rating,
    verdict: ratingVerdict(assessment.rating, assessment.unresolved),
    totalXp: assessment.totalXp,
    // Creatures (not lines) with no known XP. With any, totalXp is a floor.
    unresolved: assessment.unresolved,
    budgets: { ...assessment.budgets },
    party: {
      // seated: the active characters. test: the GM's stated test party.
      // default: nobody has set one (four at level 1).
      source: party.source,
      description: describeParty(party),
      measuredAgainst: partyPhrase(party),
    },
  };
}

/**
 * Turn what a caller named into stored combatants, resolving each one.
 *
 * @param {string} projectId
 * @param {Array<{monster?: string, entityId?: string, count?: number}>} entries
 *   `monster` is an SRD monster's rules slug ("goblin-warrior"); `entityId`
 *   is one of the project's homebrew monsters. Exactly one per entry.
 *
 * The same creature named twice is ONE line with the counts added, as the
 * app's list shows it. Every entry is resolved before anything is written, so
 * one bad name refuses the whole write rather than half of it.
 */
export async function resolveCombatants(projectId, entries) {
  if (!Array.isArray(entries)) {
    throw new ToolError(Code.REQUEST_FAILED, '`combatants` must be a list.');
  }
  const refs = entries.map((entry, i) => {
    const monster = typeof entry?.monster === 'string' ? entry.monster.trim() : '';
    const entityId = typeof entry?.entityId === 'string' ? entry.entityId.trim() : '';
    if (Boolean(monster) === Boolean(entityId)) {
      throw new ToolError(
        Code.REQUEST_FAILED,
        `combatants[${i}]: give exactly one of \`monster\` (an SRD monster's slug) or \`entityId\` ` +
          '(one of the campaign\'s own monsters).'
      );
    }
    if (entry.count !== undefined && (!Number.isInteger(entry.count) || entry.count < 1)) {
      throw new ToolError(Code.REQUEST_FAILED, `combatants[${i}]: count must be a whole number of at least 1.`);
    }
    return { source: monster ? 'rules' : 'entity', id: monster || entityId, count: entry.count ?? 1 };
  });

  // Merge first, so each creature is looked up once.
  const merged = new Map();
  for (const ref of refs) {
    const key = `${ref.source}:${ref.id}`;
    const prior = merged.get(key);
    if (prior) prior.count += ref.count;
    else merged.set(key, { ...ref });
  }

  const lines = [...merged.values()];
  const resolved = await Promise.all(lines.map((ref) => resolveOne(projectId, ref)));
  return lines.map((ref, i) => {
    const { name, cr } = resolved[i];
    return {
      ref: { source: ref.source, id: ref.id },
      count: ref.count,
      name,
      ...(cr ? { cr } : {}),
    };
  });
}

async function resolveOne(projectId, ref) {
  if (ref.source === 'rules') {
    let entry;
    try {
      entry = await call(`/rules/monster/${encodeURIComponent(ref.id)}`);
    } catch (err) {
      if (err?.detail?.status === 404) {
        throw new ToolError(
          Code.UNKNOWN_COMBATANT,
          `"${ref.id}" is not an SRD monster. Use the monster's slug from the rules reference, ` +
            'or one of the campaign\'s own monsters by entityId.',
          { source: 'rules', id: ref.id }
        );
      }
      if (err?.detail?.status === 503) {
        throw new ToolError(
          Code.RULES_UNAVAILABLE,
          'The rules reference is not loaded on this ezQuill server, so an SRD monster cannot be ' +
            'checked. Nothing was written.',
          { status: 503 }
        );
      }
      throw err;
    }
    return { name: entry.name, cr: formatChallengeRating(entry.data?.challengeRating) };
  }

  let entity;
  try {
    entity = await call(`/projects/${projectId}/entities/${encodeURIComponent(ref.id)}`);
  } catch (err) {
    if (err?.detail?.status === 404) {
      throw new ToolError(
        Code.UNKNOWN_COMBATANT,
        `No monster with id "${ref.id}" in this campaign.`,
        { source: 'entity', id: ref.id }
      );
    }
    throw err;
  }
  // Only a homebrew MONSTER fights, as in the app's combatant picker. A
  // character or a place named here is a mistake, not an encounter.
  if (entity.kind !== 'monster') {
    throw new ToolError(
      Code.UNKNOWN_COMBATANT,
      `"${entity.name}" is a ${entity.kind}, not a monster. Only a monster can be a combatant.`,
      { source: 'entity', id: ref.id, kind: entity.kind }
    );
  }
  const authored = isRecord(entity.profile?.authored) ? entity.profile.authored : {};
  return { name: entity.name, cr: formatChallengeRating(authored.challengeRating) };
}

/**
 * The node's whole metadata with `encounter` replaced: the app's
 * `withEncounter`. `nodes.metadata` is ASSIGNED on update, so a PATCH that sent
 * `{ encounter }` alone would take tags, scene notes and numbering with it.
 * Pass the metadata of the node as READ.
 */
export const withEncounter = (metadata, encounter) => ({ ...(metadata ?? {}), encounter });

/**
 * The next encounter, from the current one and a change. Combatants are
 * replaced only when given; each text field only when given, and an empty
 * string clears it.
 */
export function nextEncounter(current, { combatants, terrain, treasure, notes }) {
  const next = { combatants: combatants ?? current.combatants };
  const given = { terrain, treasure, notes };
  for (const key of TEXT_FIELDS) {
    const value = given[key] === undefined ? current[key] : given[key];
    if (typeof value === 'string' && value.trim() !== '') next[key] = value;
  }
  return next;
}
