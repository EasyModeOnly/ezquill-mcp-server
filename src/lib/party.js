/**
 * A campaign's PARTY (ezquill epic E:77, task T:1016): the characters seated in
 * it, each with this campaign's own 5e-compatible sheet.
 *
 * # Every number is the shared package's, resolved the way the sheet page does
 *
 * A sheet stores CHOICES (scores, class levels, equipment) and what happened at
 * the table (damage taken). AC, hit points and passive Perception are DERIVED,
 * every time, by `deriveSheet` from `@ezquill/rpg-5e` (ezquill DEC:272), pinned
 * at the exact version the app uses. Nothing here computes one, and no rules
 * table lives in the connector.
 *
 * `deriveSheet` takes the rules FACTS the sheet's refs resolve to, and the
 * numbers only match the app's sheet page if the facts are resolved the same
 * way. So this mirrors the app's browser path (lib/services/sheet-facts.service
 * + components/party/useDerivedSeats, useSheetFacts, useCampaignHomebrew):
 *
 *   - `readSheet` on the stored sheet, never a cast;
 *   - `resolveFactsWith` with a fetcher over `GET /rules/{kind}/{slug}`, each
 *     entry fetched once per tool call;
 *   - a 404 is a ref that resolves to nothing (left out, and reported by the
 *     derivation in `unresolved`); ANY other failure means no numbers at all,
 *     never numbers derived with every ref missing (an AC of 10 that is really
 *     "the rules did not load" must not look like an AC of 10);
 *   - the campaign's own magic items and spells (`homebrewLookup` over the
 *     project's entities) resolve `source: 'entity'` refs.
 *
 * # What happens when the rules are not loaded (a 503)
 *
 * A READ still returns the party: names, statuses, summary lines and sheet
 * versions are true without the rules, and an agent prepping a session needs
 * to know who is at the table. Only the numbers are withheld, as `null` with a
 * `numbersUnavailable` code (RULES_UNAVAILABLE), exactly as the app's Party
 * cards show a seat with no numbers. A WRITE that needs a number (Damage needs
 * the hit point maximum, a level up the scores) is refused with
 * RULES_UNAVAILABLE and nothing is written.
 */
import { deriveSheet } from '@ezquill/rpg-5e/derive';
import { homebrewLookup } from '@ezquill/rpg-5e/homebrew';
import { resolveFactsWith } from '@ezquill/rpg-5e/resolve-facts';
import { readSheet, refKey } from '@ezquill/rpg-5e/sheet';
import { call, callPaged } from './api.js';
import { Code, ToolError } from './errors.js';

/** A seat's (or sheet's) character level: the sum of its classes'. 0 with no class yet. */
export const sheetLevel = (sheet) => sheet.classes.reduce((n, c) => n + c.level, 0);

/** Thrown by the fetcher for anything but a 404, so a caller can tell a 503 apart. */
const rulesFailure = (err) =>
  err?.detail?.status === 503
    ? new ToolError(
        Code.RULES_UNAVAILABLE,
        'The rules reference is not loaded on this ezQuill server, so the sheet\'s numbers cannot be ' +
          'worked out. Do not work them out from memory.',
        { status: 503 }
      )
    : err;

/**
 * The Rules API as the caller, each entry fetched once per tool call (a party
 * of four Clerics asks for Cleric once). A missing entry is undefined; anything
 * else throws, RULES_UNAVAILABLE for a 503.
 */
export function rulesFetcher() {
  const cache = new Map();
  return (kind, slug) => {
    const key = `${kind}/${slug}`;
    let pending = cache.get(key);
    if (!pending) {
      pending = call(`/rules/${encodeURIComponent(kind)}/${encodeURIComponent(slug)}`).then(
        (entry) => (entry ? { slug: entry.slug ?? slug, name: entry.name, data: entry.data ?? {} } : undefined),
        (err) => {
          if (err?.detail?.status === 404) return undefined;
          throw rulesFailure(err);
        }
      );
      cache.set(key, pending);
    }
    return pending;
  };
}

/** Whether any of the sheets names a homebrew (`source: 'entity'`) item or spell. */
const namesHomebrew = (sheets) =>
  sheets.some(
    (s) => s.equipment.some((l) => l.item.source === 'entity') || s.spells.some((sp) => sp.spell.source === 'entity')
  );

/**
 * The campaign's own magic items and spells, as the sheet page's
 * `useCampaignHomebrew` loads them (the project's entities). Fetched only
 * when a sheet names one. A failed read is an empty lookup: the refs then
 * read as unresolved, which the result says, rather than sinking the party.
 */
export async function campaignHomebrew(projectId, sheets) {
  if (!namesHomebrew(sheets)) return homebrewLookup([]);
  try {
    const entities = await callPaged(`/projects/${encodeURIComponent(projectId)}/entities`, 'entities', {
      kind: ['magic_item', 'spell'],
      limit: 1000,
    });
    return homebrewLookup(entities);
  } catch {
    return homebrewLookup([]);
  }
}

/**
 * A sheet's facts and its derivation. `derived` is null, with `failure` (a
 * ToolError-shaped `{ code, message }`), when the rules could not be read.
 *
 * `derivationOnly` skips refs that only NAME something (spells, feats); the
 * numbers are the same either way (resolve-facts' own contract).
 */
export async function deriveWith(sheet, fetchEntry, homebrew, { derivationOnly = false } = {}) {
  try {
    const resolved = await resolveFactsWith(sheet, fetchEntry, { homebrew, derivationOnly });
    return { names: resolved.names, facts: resolved.facts, derived: deriveSheet(sheet, resolved.facts) };
  } catch (err) {
    return {
      names: new Map(),
      facts: null,
      derived: null,
      failure: {
        code: err instanceof ToolError ? err.code : Code.REQUEST_FAILED,
        message: err?.message ?? 'The rules this sheet uses could not be read.',
      },
    };
  }
}

/** Throws the failure `deriveWith` caught, for a write that cannot proceed without numbers. */
export function requireDerived(result) {
  if (result.derived) return result.derived;
  const { code, message } = result.failure ?? {};
  throw new ToolError(code ?? Code.REQUEST_FAILED, `${message} Nothing was written.`);
}

// ---------------------------------------------------------------------------
// The words around the numbers. FORMATS, not rules: the app's
// components/party/sheetFormat.ts, so the summary line reads as the Party
// card's does.
// ---------------------------------------------------------------------------

/** "life-domain" → "Life Domain", for a ref whose entry did not load. */
const humaniseSlug = (slug) =>
  slug
    .split(/[-_]/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');

/** A ref's display name: the entry's, else its slug made readable. */
const refName = (ref, names) => names.get(refKey(ref)) ?? (ref.source === 'entity' ? 'Homebrew' : humaniseSlug(ref.id));

/** "Dwarf · Cleric 3 (Life Domain) / Rogue 1 · Acolyte"; empty parts left out. */
export function sheetSummary(sheet, names) {
  const classes = sheet.classes
    .map((c) => `${refName(c.class, names)} ${c.level}${c.subclass ? ` (${refName(c.subclass, names)})` : ''}`)
    .join(' / ');
  return [sheet.species && refName(sheet.species, names), classes || 'No class yet', sheet.background && refName(sheet.background, names)]
    .filter(Boolean)
    .join(' · ');
}

/**
 * Names for the refs a summary prints that `derivationOnly` skips (subclass,
 * background), through the same cached fetcher. A failure leaves the slug.
 */
export async function summaryNames(sheet, fetchEntry, names) {
  const out = new Map(names);
  const wanted = [
    ...sheet.classes.filter((c) => c.subclass?.source === 'rules').map((c) => [c.subclass, 'subclass']),
    ...(sheet.background?.source === 'rules' ? [[sheet.background, 'background']] : []),
  ];
  await Promise.all(
    wanted.map(async ([ref, kind]) => {
      try {
        const entry = await fetchEntry(kind, ref.id);
        if (entry) out.set(refKey(ref), entry.name);
      } catch {
        // The slug, humanised, stands in.
      }
    })
  );
  return out;
}

/** The three numbers an agent prepping an encounter needs, plus what they could not account for. */
export const headlineNumbers = (derived) => ({
  armorClass: derived.armorClass.value,
  hitPoints: { ...derived.hitPoints },
  passivePerception: derived.passivePerception,
  unresolved: [...derived.unresolved],
});

/** What a seat's numbers are, or why there are none. */
export function numbersOf(result) {
  if (result.derived) return { numbers: headlineNumbers(result.derived) };
  return {
    numbers: null,
    numbersUnavailable: result.failure?.code ?? Code.REQUEST_FAILED,
    numbersNote:
      `${result.failure?.message ?? 'The rules could not be read.'} The numbers are on the sheet page in ezQuill; ` +
      'never work them out from memory.',
  };
}

/** A seat as the Party lists it. */
export function seatLine(seat, sheet, names, result) {
  return {
    seatId: seat.id,
    characterId: seat.character?.id,
    name: seat.character?.name,
    status: seat.status,
    level: sheetLevel(sheet),
    summary: sheetSummary(sheet, names),
    sheetVersion: seat.sheetVersion,
    ...numbersOf(result),
  };
}

/** A seat's sheet with every number and its breakdown (`parts` sum to each number exactly). */
export function fullSheet(seat, sheet, result) {
  return {
    seatId: seat.id,
    projectId: seat.projectId,
    character: seat.character,
    status: seat.status,
    sheetVersion: seat.sheetVersion,
    level: sheetLevel(sheet),
    summary: sheetSummary(sheet, result.names),
    // The CHOICES, as readSheet reads them: what manage_party edit_sheet changes.
    sheet,
    // Display names of every ref that resolved, by refKey ("rules:cleric").
    names: Object.fromEntries(result.names),
    ...(result.derived
      ? { derived: result.derived }
      : { derived: null, numbersUnavailable: numbersOf(result).numbersUnavailable, numbersNote: numbersOf(result).numbersNote }),
  };
}

// ---------------------------------------------------------------------------
// Writing a seat.
// ---------------------------------------------------------------------------

/**
 * The current version when a sheet write was refused for being stale, else
 * undefined. The API's 409 carries it in `error.details.sheetVersion`; any
 * other 409 (already seated, still linked) is not this. The app's
 * `staleSheetVersion` (lib/errors/stale-sheet-version.ts).
 */
export function staleSheetVersion(err) {
  if (err?.detail?.status !== 409) return undefined;
  const version = err.body?.error?.details?.sheetVersion;
  return Number.isInteger(version) ? version : undefined;
}

/**
 * PATCH a seat, mapping a stale sheet to STALE_SHEET. Never retried: the GM
 * (or a player) changed the sheet since it was read, and replaying this write
 * over theirs would undo their damage or spent slot. The agent re-reads and
 * decides whether the change still stands.
 */
export async function patchSeat(projectId, seatId, body) {
  try {
    return await call(`/projects/${encodeURIComponent(projectId)}/seats/${encodeURIComponent(seatId)}`, {
      method: 'PATCH',
      body,
    });
  } catch (err) {
    const current = staleSheetVersion(err);
    if (current !== undefined) {
      throw new ToolError(
        Code.STALE_SHEET,
        'This sheet was changed somewhere else since it was read, so nothing was written. Read the seat ' +
          'again (get_party scope "seat") and make the change again if it still stands.',
        { seatId, sheetVersion: current, sentVersion: body.ifSheetVersion }
      );
    }
    throw conflictAsRequestFailed(err);
  }
}

/**
 * Any other 409 on a seat is a refusal with a reason ("already seated", "this
 * campaign still uses …"), not a stale prose write, which is what the generic
 * mapping would call it.
 */
export function conflictAsRequestFailed(err) {
  if (err instanceof ToolError && err.detail?.status === 409 && err.code === Code.STALE_CONTENT) {
    const out = new ToolError(Code.REQUEST_FAILED, err.message, err.detail);
    out.body = err.body;
    return out;
  }
  return err;
}

export const readSeat = (projectId, seatId) =>
  call(`/projects/${encodeURIComponent(projectId)}/seats/${encodeURIComponent(seatId)}`);

/**
 * The rules refs a sheet names that resolved to nothing, as "kind source:id".
 * Read from a FULL resolution's `names`: every ref that resolved has one.
 */
export function unknownRefs(sheet, names) {
  const refs = [
    ...sheet.classes.flatMap((c) => [['class', c.class], ...(c.subclass ? [['subclass', c.subclass]] : [])]),
    ...(sheet.species ? [['species', sheet.species]] : []),
    ...(sheet.background ? [['background', sheet.background]] : []),
    ...sheet.feats.map((f) => ['feat', f]),
    ...sheet.equipment.map((l) => ['item', l.item]),
    ...sheet.spells.map((s) => ['spell', s.spell]),
  ];
  return [...new Set(refs.filter(([, ref]) => !names.has(refKey(ref))).map(([kind, ref]) => `${kind} ${refKey(ref)}`))];
}

export { readSheet };
