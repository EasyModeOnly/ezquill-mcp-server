/**
 * Proposing a reveal for the DM to confirm (ezquill T:994, DEC:255).
 *
 * # It proposes; it never shows, and the API holds that, not this file
 *
 * A reveal decides what a player reads at the table. The connector may
 * PROPOSE one: it is stored unshown, is no player's to see and no one's inbox
 * item, and waits for the DM to confirm it in ezQuill, which rebuilds it from
 * what the entry holds then. So there is no confirm, retract or discard action
 * here, and nothing here calls /play. The API refuses those to a connector
 * token anyway (403 `connector_propose_only`, mapped to PROPOSE_ONLY), so
 * their absence here is the polite half of a rule enforced elsewhere.
 *
 * # Secrets stay on the DM's side unless the DM picks them
 *
 * The body names field KEYS, never text: the server builds the snapshot. When
 * no keys are given, the preview's defaults are sent, and the server never
 * defaults a secret. A secret key reaches a proposal only when the caller
 * named it, and the result says which ones it did.
 */
import { call } from '../lib/api.js';
import { ToolError, Code } from '../lib/errors.js';

const CONFIRM_WHERE =
  'The DM confirms it in ezQuill: on the entry, What the party knows → Review and reveal… (or Discard).';

export const NOT_SHOWN =
  'Nothing has been shown to anyone yet. This is a PROPOSAL: no player can see it until the DM confirms it. ' +
  CONFIRM_WHERE;

export const tools = [
  {
    name: 'propose_reveal',
    description:
      "Propose a reveal in a 5e-compatible campaign, for the DM to confirm in ezQuill. It never shows " +
      'anything to a player: say so. "options" lists the field keys the entry holds (with each one\'s ' +
      'layer; "secret" is DM only and never ticked by default) and what the players would read. ' +
      '"propose" stores the proposal; omit fields for the defaults.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        action: { type: 'string', enum: ['options', 'propose'] },
        targetType: {
          type: 'string',
          enum: ['entity', 'node', 'event', 'note'],
          description: 'What it reveals: a story-world entry, a handout or read-aloud node, a timeline event, or a note with only your words.',
        },
        targetId: { type: 'string', description: 'Required unless targetType is note.' },
        fields: {
          type: 'array',
          items: { type: 'string' },
          description:
            'Keys from "options": name, description, profile.<key>, secret.<key>, relation.<id>; ' +
            'title, text; title, when, description, character.<id>, location.<id>. Omit for the defaults.',
        },
        audience: {
          type: 'string',
          enum: ['party', 'player'],
          description: 'For propose. Default party. "player" needs playerId (get_journal lists the players).',
        },
        playerId: { type: 'string' },
        sessionId: {
          type: 'string',
          description: 'For propose: the session node it belongs to. "between" for between sessions; omit for the latest session.',
        },
        note: { type: 'string', description: 'What they heard, in your words. The players read it as written.' },
      },
      required: ['projectId', 'action', 'targetType'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false },

    async handler(args) {
      const { projectId, action } = args;
      const target = targetOf(args);

      if (action === 'options') {
        const preview = await reveals(() => previewOf(projectId, target, args.fields, args.note));
        return {
          options: (preview.options ?? []).map((o) => ({
            key: o.key,
            layer: o.layer,
            value: o.value,
            ticksByDefault: Boolean(o.default),
          })),
          wouldRead: told(preview.content),
          note:
            'Secret keys are the DM\'s and are never proposed unless named in fields. ' +
            'Nothing is stored or shown by this action.',
        };
      }

      if (action === 'propose') {
        const audience = args.audience ?? 'party';
        if (audience === 'player' && !args.playerId) {
          throw new ToolError(Code.REQUEST_FAILED, 'audience "player" needs a playerId. get_journal lists the players.');
        }
        if (audience === 'party' && args.playerId) {
          throw new ToolError(Code.REQUEST_FAILED, 'playerId names one player; drop it to propose to the party, or set audience "player".');
        }

        // Always previewed first: it is where the defaults come from when no
        // keys were named, and a key the entry does not hold is refused here
        // with the keys it does hold, rather than as a bare 400.
        const preview = await reveals(() => previewOf(projectId, target));
        const options = preview.options ?? [];
        const offered = new Set(options.map((o) => o.key));
        const fields = args.fields ?? options.filter((o) => o.default).map((o) => o.key);
        const unknown = fields.filter((k) => !offered.has(k));
        if (unknown.length > 0) {
          throw new ToolError(
            Code.REQUEST_FAILED,
            `This entry holds no ${unknown.join(', ')}. Use action "options" to see what it holds.`,
            { offered: [...offered] }
          );
        }
        if (fields.length === 0 && !args.note?.trim()) {
          throw new ToolError(
            Code.REQUEST_FAILED,
            'Nothing to propose: name some fields, or give a note of what they heard.',
            { offered: [...offered] }
          );
        }

        const body = {
          ...target,
          audience,
          ...(audience === 'player' ? { playerId: args.playerId } : {}),
          fields,
          ...(args.note ? { note: args.note } : {}),
          ...sessionOf(args.sessionId),
          // The one thing this tool exists to send. Without it the API would
          // be asked to SHOW the reveal, which it refuses a connector.
          propose: true,
        };
        const created = await reveals(() =>
          call(`/projects/${projectId}/reveals`, { method: 'POST', body })
        );

        const secrets = fields.filter((k) => layerOf(options, k) === 'secret');
        return {
          proposed: created.id,
          status: created.status,
          shownToAnyone: false,
          audience: audience === 'player' ? { player: created.playerName || args.playerId } : 'the party',
          session: created.sessionTitle ?? 'Between sessions',
          wouldRead: told(created.content),
          ...(secrets.length > 0
            ? { includesSecrets: secrets, secretNote: 'You named DM-only keys; if confirmed, the audience reads them.' }
            : {}),
          message: NOT_SHOWN,
        };
      }

      throw new ToolError(Code.REQUEST_FAILED, `Unknown action: ${action}`);
    },
  },
];

function targetOf({ targetType, targetId }) {
  if (targetType === 'note') {
    if (targetId) throw new ToolError(Code.REQUEST_FAILED, 'A note names nothing: drop targetId.');
    return { targetType };
  }
  if (!targetId) throw new ToolError(Code.REQUEST_FAILED, `A ${targetType} reveal needs a targetId.`);
  return { targetType, targetId };
}

function sessionOf(sessionId) {
  if (sessionId === undefined || sessionId === null) return {};
  // The API reads a pointer to "" as "Between sessions"; an agent is likelier
  // to say the word than to send an empty string on purpose.
  if (sessionId === '' || sessionId === 'between') return { sessionNodeId: '' };
  return { sessionNodeId: sessionId };
}

function previewOf(projectId, target, fields, note) {
  return call(`/projects/${projectId}/reveals/preview`, {
    method: 'POST',
    body: { ...target, ...(fields ? { fields } : {}), ...(note ? { note } : {}) },
  });
}

function layerOf(options, key) {
  return options.find((o) => o.key === key)?.layer;
}

/** The audience-facing snapshot, as the players would read it. */
function told(content) {
  return {
    items: (content?.items ?? []).map((i) => ({ key: i.key, layer: i.layer, value: i.value })),
    ...(content?.note ? { note: content.note } : {}),
  };
}

/**
 * Says what a refusal means for a REVEAL, where the generic wording would
 * mislead: a 403 here is the propose-only rule or a role, not a missing grant
 * the person could fix by reconnecting, and a 409 means the campaign moved.
 */
async function reveals(run) {
  try {
    return await run();
  } catch (err) {
    if (!(err instanceof ToolError)) throw err;
    if (err.code === Code.PROPOSE_ONLY) {
      throw new ToolError(
        Code.PROPOSE_ONLY,
        'ezQuill lets a connected application only PROPOSE a reveal. Nothing was shown. ' + CONFIRM_WHERE,
        err.detail
      );
    }
    if (err.detail?.status === 403 && err.code === Code.FORBIDDEN_SCOPE) {
      throw new ToolError(
        Code.FORBIDDEN_SCOPE,
        `${err.message}. Proposing a reveal needs the write grant, and the campaign's owner or an editor. Nothing was shown.`,
        err.detail
      );
    }
    if (err.detail?.status === 409) {
      throw new ToolError(
        Code.REQUEST_FAILED,
        `${err.message}. The campaign changed while proposing; read get_journal and try again. Nothing was shown.`,
        err.detail
      );
    }
    throw err;
  }
}
