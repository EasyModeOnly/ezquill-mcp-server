/**
 * Reading a campaign's Party (ezquill E:77, T:1016): who is seated, with the
 * AC, hit points and passive Perception the sheet page shows, one seat's whole
 * sheet with every number's breakdown, and the caller's own character library.
 *
 * Every number comes from `@ezquill/rpg-5e`, resolved as the app resolves it:
 * see src/lib/party.js. The connector acts as the GAME MASTER here: it reads
 * through the campaign's seats routes, never /play.
 */
import { readSheet } from '@ezquill/rpg-5e/sheet';
import { call, callPaged } from '../lib/api.js';
import { Code, ToolError } from '../lib/errors.js';
import {
  campaignHomebrew,
  deriveWith,
  fullSheet,
  readSeat,
  rulesFetcher,
  seatLine,
  sheetLevel,
  sheetSummary,
  summaryNames,
} from '../lib/party.js';

const requireProject = (projectId, scope) => {
  if (!projectId) throw new ToolError(Code.REQUEST_FAILED, `scope "${scope}" needs \`projectId\` (the campaign).`);
};

async function listParty(projectId) {
  const pid = encodeURIComponent(projectId);
  const response = await call(`/projects/${pid}/seats`);
  // Active first, then in the order they joined: the API's order, kept.
  const seats = Array.isArray(response?.items) ? response.items : [];
  const sheets = seats.map((seat) => readSheet(seat.sheet));
  const fetchEntry = rulesFetcher();
  const homebrew = await campaignHomebrew(projectId, sheets);

  const party = await Promise.all(
    seats.map(async (seat, i) => {
      const result = await deriveWith(sheets[i], fetchEntry, homebrew, { derivationOnly: true });
      const names = await summaryNames(sheets[i], fetchEntry, result.names);
      return seatLine(seat, sheets[i], names, result);
    })
  );
  return {
    party,
    ...(party.length === 0
      ? { note: 'Nobody is seated in this campaign. manage_party seat puts a character from the library here.' }
      : {}),
  };
}

async function oneSeat(projectId, seatId) {
  const seat = await readSeat(projectId, seatId);
  const sheet = readSheet(seat.sheet);
  const homebrew = await campaignHomebrew(projectId, [sheet]);
  // A FULL resolution, as the sheet page does: it prints every ref's name.
  const result = await deriveWith(sheet, rulesFetcher(), homebrew);
  return fullSheet(seat, sheet, result);
}

async function library() {
  // At the API root, not under /api/v1; made on first read.
  const world = await call('/me/library', { root: true });
  const entities = await callPaged(`/worlds/${encodeURIComponent(world.id)}/entities`, 'entities', {
    kind: 'character',
    limit: 200,
  });
  return {
    libraryId: world.id,
    characters: entities.map((e) => {
      const stored = e.metadata?.baseSheet;
      const base = stored === undefined || stored === null ? null : readSheet(stored);
      return {
        id: e.id,
        name: e.name,
        ...(e.description ? { description: e.description } : {}),
        // As "Your characters" prints it: names unresolved, slugs humanised.
        baseSheet: base ? { level: sheetLevel(base), summary: sheetSummary(base, new Map()) } : null,
      };
    }),
  };
}

export const tools = [
  {
    name: 'get_party',
    description:
      'A 5e-compatible campaign\'s Party, read as its game master. scope "party" (default): each seated ' +
      'character, active seats first, with name, status, summary line, sheetVersion and `numbers` — AC, ' +
      'hit points (current, max, temp), passive Perception and `unresolved` (what could not be looked up, in words) — derived exactly as ' +
      'the sheet page derives them. `numbers` is null with `numbersUnavailable` when the rules could not ' +
      'be read: never work a number out yourself. scope "seat" (seatId): the whole sheet — the stored ' +
      'choices, every ref\'s name, and `derived`, where every number carries `parts` that sum to it. ' +
      'scope "library": the caller\'s own characters, for manage_party seat.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: 'The campaign. Not needed for scope "library".' },
        scope: { type: 'string', enum: ['party', 'seat', 'library'] },
        seatId: { type: 'string', description: 'For scope "seat".' },
      },
    },
    annotations: { readOnlyHint: true },

    async handler({ projectId, scope, seatId } = {}) {
      const which = scope ?? (seatId ? 'seat' : 'party');
      switch (which) {
        case 'party':
          requireProject(projectId, which);
          return listParty(projectId);
        case 'seat':
          requireProject(projectId, which);
          if (!seatId) throw new ToolError(Code.REQUEST_FAILED, 'scope "seat" needs `seatId`.');
          return oneSeat(projectId, seatId);
        case 'library':
          return library();
        default:
          throw new ToolError(Code.REQUEST_FAILED, `Unknown scope: ${scope}`);
      }
    },
  },
];
