/**
 * Changing a campaign's Party (ezquill E:77, T:1016), as its game master:
 * characters in the caller's library, seats in a campaign, hit points, and a
 * sheet's CHOICES.
 *
 * # Choices, never numbers (D:50 §3)
 *
 * There is no field for AC, a modifier or hit points. Damage, Heal and Temp
 * are the package's `play` rules (`takeDamage`, `heal`,
 * `setTemporaryHitPoints`) written through `withPlay`; Edit is its
 * `editProblems` + `withEdits`; a level is `levelUpProblems` +
 * `applyLevelUp` + `withLevelUp`. Each of those writes its own keys over the
 * sheet AS STORED and keeps every other key, because `campaign_seats.sheet`
 * ASSIGNS and `readSheet` drops what it does not know: writing a `readSheet`
 * result back would delete whatever a newer client put there.
 *
 * # Every sheet write is guarded, and a stale one is never retried
 *
 * The GM and (from E:78) a player write one sheet. Every sheet write sends
 * the `sheetVersion` it read as `ifSheetVersion`; a refusal is STALE_SHEET with
 * the current version, and the connector does NOT re-read and replay: the
 * other write may have been damage, and replaying over it undoes it.
 *
 * # "Make this the base sheet" is its own action
 *
 * It overwrites the character's base sheet in their library (DEC:260 answer
 * 4), which every future seat starts from. So it is `make_base` and nothing
 * else ever calls it as a side effect.
 */
import { isDeepStrictEqual } from 'node:util';
import { ABILITIES } from '@ezquill/rpg-5e/character-tables';
import { applyLevelUp, levelUpProblems, withLevelUp } from '@ezquill/rpg-5e/level-up';
import { heal, setTemporaryHitPoints, takeDamage, withPlay } from '@ezquill/rpg-5e/play';
import { emptySheet, readSheet, refKey } from '@ezquill/rpg-5e/sheet';
import { EDITED_KEYS, editProblems, withEdits } from '@ezquill/rpg-5e/sheet-edit';
import { homebrewLookup } from '@ezquill/rpg-5e/homebrew';
import { call } from '../lib/api.js';
import { Code, ToolError } from '../lib/errors.js';
import {
  campaignHomebrew,
  conflictAsRequestFailed,
  deriveWith,
  patchSeat,
  readSeat,
  requireDerived,
  rulesFetcher,
  seatLine,
  sheetLevel,
  sheetSummary,
  unknownRefs,
} from '../lib/party.js';

const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Keys holding a fixed set of numbers, which a caller may give in part. */
const RECORD_KEYS = ['baseScores', 'coins'];

/** Keys whose change can name a rules entry, so the refs are checked. */
const REF_KEYS = new Set(['feats', 'equipment', 'spells']);

function need(args, ...keys) {
  const missing = keys.filter((k) => args[k] === undefined || args[k] === null || args[k] === '');
  if (missing.length) {
    throw new ToolError(Code.REQUEST_FAILED, `${args.action} needs ${missing.map((k) => `\`${k}\``).join(' and ')}.`);
  }
}

/**
 * Whether `readSheet` kept everything the caller GAVE: every value given comes
 * back equal, every array the same length, every object key given still there.
 * What it ADDS is fine: a class entry the caller wrote without
 * `hitPointRolls` reads back with `[]`, which is the reader filling in its
 * default (the fixed value), not changing a choice. Only something dropped or
 * altered refuses.
 */
function keptAsGiven(given, read) {
  if (given === undefined) return true;
  if (Array.isArray(given)) {
    return Array.isArray(read) && read.length === given.length && given.every((g, i) => keptAsGiven(g, read[i]));
  }
  if (isRecord(given)) {
    return isRecord(read) && Object.keys(given).every((k) => keptAsGiven(given[k], read[k]));
  }
  return isDeepStrictEqual(given, read);
}

/**
 * The keys of `given` that `readSheet` would not keep as given (keptAsGiven),
 * each with what it would read instead (null for a key it drops). Empty means
 * the sheet passes `readSheet` with every choice intact.
 */
function fieldsReadSheetChanges(given, read, keys) {
  const fields = {};
  for (const key of keys) {
    if (!keptAsGiven(given[key], read[key])) fields[key] = read[key] === undefined ? null : read[key];
  }
  return fields;
}

function refuseFields(fields) {
  if (Object.keys(fields).length === 0) return;
  throw new ToolError(
    Code.INVALID_SHEET,
    `The sheet's reader would not keep ${Object.keys(fields).join(', ')} as given, so nothing was written. ` +
      '`fields` shows what it would read instead (null: a key it does not know).',
    { fields }
  );
}

function refuseProblems(problems) {
  if (problems.length === 0) return;
  throw new ToolError(Code.INVALID_SHEET, `${problems.join(' ')} Nothing was written.`, { problems });
}

function refuseUnknown(refs) {
  if (refs.length === 0) return;
  throw new ToolError(
    Code.INVALID_SHEET,
    'These resolve to no rules entry (an SRD slug) or campaign homebrew entry: ' +
      `${refs.join(', ')}. Nothing was written; never invent a ref.`,
    { unknownRefs: refs }
  );
}

/** The seat as the Party lists it, with the numbers after a write (best effort). */
async function lineAfter(projectId, seat, fetchEntry) {
  const sheet = readSheet(seat.sheet);
  const homebrew = await campaignHomebrew(projectId, [sheet]);
  const result = await deriveWith(sheet, fetchEntry ?? rulesFetcher(), homebrew, { derivationOnly: true });
  return seatLine(seat, sheet, result.names, result);
}

/** A seat read for a sheet write: as stored, as read, and derived. */
async function loadForWrite(projectId, seatId) {
  const seat = await readSeat(projectId, seatId);
  const sheet = readSheet(seat.sheet);
  const fetchEntry = rulesFetcher();
  const homebrew = await campaignHomebrew(projectId, [sheet]);
  return { seat, sheet, fetchEntry, homebrew };
}

async function createCharacter(args) {
  const name = typeof args.name === 'string' ? args.name.trim() : '';
  if (!name) need({ ...args, name: '' }, 'name');
  const given = args.sheet ?? {};
  if (!isRecord(given)) throw new ToolError(Code.INVALID_SHEET, '`sheet` must be an object.', {});

  // Defaults for what was not given; a record (scores, coins, play) may be
  // given in part. Everything else must be what readSheet would read.
  const base = emptySheet();
  const candidate = { ...base, ...given };
  for (const key of [...RECORD_KEYS, 'play']) {
    if (isRecord(given[key])) candidate[key] = { ...base[key], ...given[key] };
  }
  const sheet = readSheet(candidate);
  refuseFields(fieldsReadSheetChanges(candidate, sheet, [...new Set([...Object.keys(candidate), ...Object.keys(sheet)])]));
  refuseProblems(editProblems(sheet));

  // Every ref must be something that exists. A library sheet has no campaign,
  // so no homebrew resolves in it (as in the app's library).
  const resolved = await deriveWith(sheet, rulesFetcher(), homebrewLookup([]));
  requireDerived(resolved);
  refuseUnknown(unknownRefs(sheet, resolved.names));

  const world = await call('/me/library', { root: true });
  const created = await call(`/worlds/${encodeURIComponent(world.id)}/entities`, {
    method: 'POST',
    body: {
      kind: 'character',
      name,
      ...(typeof args.description === 'string' && args.description.trim() ? { description: args.description.trim() } : {}),
      status: 'active',
      metadata: { baseSheet: sheet },
    },
  });
  return {
    created: {
      characterId: created.id,
      name: created.name,
      libraryId: world.id,
      level: sheetLevel(sheet),
      summary: sheetSummary(sheet, resolved.names),
    },
    numbers: {
      armorClass: resolved.derived.armorClass.value,
      hitPoints: { ...resolved.derived.hitPoints },
      passivePerception: resolved.derived.passivePerception,
      unresolved: [...resolved.derived.unresolved],
    },
  };
}

async function seatCharacter(args) {
  need(args, 'projectId', 'characterId');
  let seat;
  try {
    seat = await call(`/projects/${encodeURIComponent(args.projectId)}/seats`, {
      method: 'POST',
      body: { entityId: args.characterId, ...(args.copyFromSeat ? { copyFromSeat: args.copyFromSeat } : {}) },
    });
  } catch (err) {
    throw conflictAsRequestFailed(err);
  }
  return { seated: await lineAfter(args.projectId, seat) };
}

async function setStatus(args) {
  need(args, 'projectId', 'seatId', 'status');
  if (!['active', 'retired', 'dead'].includes(args.status)) {
    throw new ToolError(Code.REQUEST_FAILED, '`status` is active, retired or dead.');
  }
  // A status change never touches the sheet, so it carries no version.
  const seat = await patchSeat(args.projectId, args.seatId, { status: args.status });
  return { updated: await lineAfter(args.projectId, seat) };
}

async function hitPoints(args) {
  need(args, 'projectId', 'seatId', 'amount');
  if (!Number.isInteger(args.amount) || args.amount < 0) {
    throw new ToolError(Code.REQUEST_FAILED, '`amount` is a whole number, 0 or more.');
  }
  const { seat, sheet, fetchEntry, homebrew } = await loadForWrite(args.projectId, args.seatId);
  let play;
  if (args.action === 'damage') {
    // Damage is held to the derived maximum, so it needs the numbers.
    const derived = requireDerived(await deriveWith(sheet, fetchEntry, homebrew, { derivationOnly: true }));
    play = takeDamage(sheet.play, args.amount, derived.hitPoints.max);
  } else if (args.action === 'heal') {
    play = heal(sheet.play, args.amount);
  } else {
    play = setTemporaryHitPoints(sheet.play, args.amount);
  }
  const updated = await patchSeat(args.projectId, args.seatId, {
    sheet: withPlay(seat.sheet, play),
    ifSheetVersion: seat.sheetVersion,
  });
  return { updated: await lineAfter(args.projectId, updated, fetchEntry) };
}

async function editSheet(args) {
  need(args, 'projectId', 'seatId', 'changes');
  const changes = args.changes;
  if (!isRecord(changes) || Object.keys(changes).length === 0) {
    throw new ToolError(Code.INVALID_SHEET, '`changes` is an object of the fields to replace.', {});
  }
  const notEditable = Object.keys(changes).filter((k) => !EDITED_KEYS.includes(k));
  if (notEditable.length) {
    throw new ToolError(
      Code.INVALID_SHEET,
      `${notEditable.join(', ')} cannot be edited here. Classes and levels change with level_up, hit points ` +
        'with damage / heal / temp_hp, and no derived number (AC, a modifier, a save) is ever written: ' +
        'a bonus a feature or item adds is a labelled `adjustments` entry. Nothing was written.',
      { notEditable, editable: [...EDITED_KEYS] }
    );
  }

  const { seat, sheet, fetchEntry, homebrew } = await loadForWrite(args.projectId, args.seatId);
  // Rebuilt WHOLE from what was read; a record may be given in part.
  const edited = { ...sheet };
  for (const [key, value] of Object.entries(changes)) {
    edited[key] = RECORD_KEYS.includes(key) && isRecord(value) ? { ...sheet[key], ...value } : value;
  }
  const next = withEdits(seat.sheet, edited);
  refuseFields(fieldsReadSheetChanges(edited, readSheet(next), Object.keys(changes)));
  refuseProblems(editProblems(edited));

  if (Object.keys(changes).some((k) => REF_KEYS.has(k))) {
    // Only refs this edit ADDS are refused: one already unresolved on the
    // sheet is the sheet's, and reported by get_party.
    const before = await deriveWith(sheet, fetchEntry, homebrew);
    const after = await deriveWith(edited, fetchEntry, homebrew);
    requireDerived(after);
    const known = new Set(before.derived ? unknownRefs(sheet, before.names) : []);
    refuseUnknown(unknownRefs(edited, after.names).filter((r) => !known.has(r)));
  }

  const updated = await patchSeat(args.projectId, args.seatId, { sheet: next, ifSheetVersion: seat.sheetVersion });
  return { updated: await lineAfter(args.projectId, updated, fetchEntry) };
}

async function levelUp(args) {
  need(args, 'projectId', 'seatId', 'classSlug');
  if (args.hitPointRoll !== undefined && args.hitPointRoll !== null && !Number.isInteger(args.hitPointRoll)) {
    throw new ToolError(Code.REQUEST_FAILED, '`hitPointRoll` is the die as rolled, or omitted for the fixed value.');
  }
  const { seat, sheet, fetchEntry, homebrew } = await loadForWrite(args.projectId, args.seatId);
  const derived = requireDerived(await deriveWith(sheet, fetchEntry, homebrew, { derivationOnly: true }));

  const choice = {
    classSlug: args.classSlug,
    hitPoints: Number.isInteger(args.hitPointRoll) ? args.hitPointRoll : null,
    ...(args.subclassSlug ? { subclassSlug: args.subclassSlug } : {}),
    ...(isRecord(args.asi) ? { asi: args.asi } : {}),
    ...(isRecord(args.boon) ? { boon: args.boon } : {}),
  };
  const next = applyLevelUp(sheet, choice);
  const after = await deriveWith(next, fetchEntry, homebrew, { derivationOnly: true });
  requireDerived(after);
  const classRef = { source: 'rules', id: args.classSlug };
  const hitDie = after.facts.classes.get(refKey(classRef))?.hitDie;
  if (hitDie === undefined) refuseUnknown([`class ${refKey(classRef)}`]);

  const scores = Object.fromEntries(ABILITIES.map((a) => [a, derived.abilities[a].score]));
  refuseProblems(levelUpProblems(sheet, choice, scores, hitDie));

  const updated = await patchSeat(args.projectId, args.seatId, {
    sheet: withLevelUp(seat.sheet, next),
    ifSheetVersion: seat.sheetVersion,
  });
  return { updated: await lineAfter(args.projectId, updated, fetchEntry) };
}

async function makeBase(args) {
  need(args, 'projectId', 'seatId');
  const result = await call(
    `/projects/${encodeURIComponent(args.projectId)}/seats/${encodeURIComponent(args.seatId)}/make-base`,
    { method: 'POST' }
  );
  const base = readSheet(result?.baseSheet);
  return {
    baseSheetReplaced: {
      characterId: result?.entityId,
      level: sheetLevel(base),
      summary: sheetSummary(base, new Map()),
    },
    note: 'New seats of this character start from this sheet. No other campaign\'s sheet changed.',
  };
}

export const tools = [
  {
    name: 'manage_party',
    description:
      'Change a 5e-compatible campaign\'s Party as its game master. create_character: a character in ' +
      'your library, with a base sheet of CHOICES (refs by SRD slug) that the sheet reader keeps as given. ' +
      'seat: a library character into the campaign, from its base sheet or copyFromSeat. set_status: ' +
      'active, retired or dead. damage / heal / temp_hp: an amount, by the rules ezQuill applies. ' +
      'edit_sheet: replace choice fields (scores, increases, proficiencies, feats, equipment, coins, ' +
      'spells, labelled bonuses in `adjustments`). level_up: one level in a class. make_base: replace ' +
      'the character\'s base sheet with this seat\'s; only when asked. No action writes a derived number. ' +
      'A sheet changed since it was read is refused with STALE_SHEET: read the seat again and decide; never ' +
      'replay blindly.',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'create_character',
            'seat',
            'set_status',
            'damage',
            'heal',
            'temp_hp',
            'edit_sheet',
            'level_up',
            'make_base',
          ],
        },
        projectId: { type: 'string', description: 'The campaign. Every action but create_character.' },
        seatId: { type: 'string', description: 'The seat (get_party). For every seat action.' },
        characterId: { type: 'string', description: 'For seat: a character from get_party scope "library".' },
        copyFromSeat: {
          type: 'string',
          description: 'For seat: start from this seat\'s sheet (a seat of the same character) instead of the base sheet.',
        },
        status: { type: 'string', enum: ['active', 'retired', 'dead'], description: 'For set_status.' },
        amount: { type: 'integer', minimum: 0, description: 'For damage, heal and temp_hp. temp_hp replaces any temp HP held.' },
        name: { type: 'string', description: 'For create_character.' },
        description: { type: 'string', description: 'For create_character: a short line about them.' },
        sheet: {
          type: 'object',
          description:
            'For create_character: the base sheet (the package\'s Sheet shape: baseScores, classes [{class: ' +
            '{source:"rules",id}, level, hitPointRolls}], species, background, skillProficiencies, equipment ' +
            '[{item, quantity, equipped, attuned}], …). Omitted fields default; baseScores and coins may be partial.',
        },
        changes: {
          type: 'object',
          description:
            'For edit_sheet: the fields to replace, each WHOLE (a list is the complete new list). ' +
            'baseScores and coins may be partial. Editable: baseScores, abilityIncreases, skillProficiencies, ' +
            'skillExpertise, extraSaveProficiencies, feats, toolProficiencies, languages, equipment, otherGear, ' +
            'coins, spells, adjustments ({target, value, note}).',
        },
        classSlug: { type: 'string', description: 'For level_up: the class gaining the level (SRD slug).' },
        hitPointRoll: {
          type: 'integer',
          description: 'For level_up: the hit die as the player rolled it. Omit for the fixed value; never invent a roll.',
        },
        subclassSlug: { type: 'string', description: 'For level_up at class level 3.' },
        asi: {
          type: 'object',
          description:
            'For level_up at an ASI level: {kind:"plusTwo", ability} | {kind:"plusOneEach", first, second} | ' +
            '{kind:"feat", slug, ability}.',
        },
        boon: { type: 'object', description: 'For level_up at level 19: {slug, ability}.' },
      },
      required: ['action'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false },

    async handler(args = {}) {
      switch (args.action) {
        case 'create_character':
          return createCharacter(args);
        case 'seat':
          return seatCharacter(args);
        case 'set_status':
          return setStatus(args);
        case 'damage':
        case 'heal':
        case 'temp_hp':
          return hitPoints(args);
        case 'edit_sheet':
          return editSheet(args);
        case 'level_up':
          return levelUp(args);
        case 'make_base':
          return makeBase(args);
        default:
          throw new ToolError(Code.REQUEST_FAILED, `Unknown action: ${args.action}`);
      }
    },
  },
];
