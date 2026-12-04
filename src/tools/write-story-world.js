/**
 * Changing the story world: entities, their relationships, and who is in a
 * scene.
 */
import { call } from '../lib/api.js';
import { ToolError, Code } from '../lib/errors.js';
import { resolveProfile, withAuthoredProfile } from '../lib/profile.js';
import { resolveProduction, withProduction } from '../lib/production.js';
import { STATE_FIELDS, explainWorldRefusal, readCampaignState, withCampaignState } from '../lib/worlds.js';

export const tools = [
  {
    name: 'manage_entity',
    description:
      'Create or change a character, place, faction, item or research note, and the ' +
      'relationships between them. A world\'s entity needs owner or editor on the world to ' +
      'change; set_state records what happened to any entity in THIS campaign only ' +
      '(dead here, alive in another), with just a campaign role.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        action: {
          type: 'string',
          enum: ['create', 'update', 'relate', 'unrelate', 'delete', 'restore', 'set_state'],
        },
        entityId: { type: 'string', description: 'Required by everything except create.' },
        kind: {
          type: 'string',
          description: 'character, location, faction, item, term, research, worldbuilding, theme…',
        },
        name: { type: 'string' },
        owner: {
          type: 'string',
          enum: ['series', 'project'],
          description:
            'For create, in a season of a show: "series" puts it in the whole show, so ' +
            'every season shares one (the default for a show\'s cast, sets and props); ' +
            '"project" keeps it to this season, for a one-season guest. Ignored outside a series.',
        },
        description: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
        profile: {
          type: 'object',
          description:
            'Kind-specific fields — role, age, occupation, notes and so on. Merged with ' +
            "what is already there; the writer's existing values are never dropped.",
        },
        production: {
          type: 'object',
          description:
            'Shortform video only: what the video generator needs to draw this, which every ' +
            "shot's prompt is compiled from. Character: elementId, look, voiceId, voiceName. " +
            'Set: elementId, plates, geography, noSpeech, noSpeechReason. Prop: elementId, ' +
            'appearance, neverBecomes (array). Any set, prop or item may add allowedText (string or array): ' +
            'the exact lettering it shows, e.g. "HOCK HEAVEN" — the prompt then allows that text and no other. ' +
            'An item linked present with elementId or appearance is compiled as a prop. ' +
            'elementId is the reference asset (Higgsfield ' +
            'Element, Runway reference, Kling subject). NEVER put these in profile — the ' +
            'compiler does not read it. Merged with what is there; an empty value clears the ' +
            "edit and falls back to the imported bible's.",
        },
        toEntityId: { type: 'string', description: 'For relate: the other end.' },
        relationKind: {
          type: 'string',
          description:
            'For relate: parent_of, mentor_of, member_of, based_in, documents… Directed, ' +
            'read from this entity to the other.',
        },
        inverseKind: {
          type: 'string',
          description:
            'For relate: how the edge reads from the OTHER end — child_of, student_of. ' +
            'One row then serves both directions.',
        },
        relationId: { type: 'string', description: 'For unrelate.' },
        state: {
          type: 'object',
          description:
            "For set_state, in a campaign: this campaign's record of the entity. status (a " +
            'character: alive, dead, missing, unknown; anything else: unknown, destroyed), ' +
            'attitude (friendly, indifferent, hostile; characters and factions), whereNow (a ' +
            'location id, or for an item a character), notes. Merged with what is recorded; ' +
            'An empty string clears a field.',
          properties: {
            status: { type: 'string' },
            attitude: { type: 'string' },
            whereNow: { type: 'string' },
            notes: { type: 'string' },
          },
        },
      },
      required: ['projectId', 'action'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false },

    async handler(args) {
      const { projectId, action } = args;
      const base = `/projects/${projectId}/entities`;
      // A write to a WORLD's entity through a campaign needs a role on the
      // world. On a 403 only, the entity is read to find its world and the
      // refusal is said as that (ROLE_REQUIRED), not as a missing scope.
      const asShared = (run) =>
        explainWorldRefusal(run, async () => (await call(`${base}/${args.entityId}`))?.worldId, call);

      switch (action) {
        case 'create': {
          if (!args.name || !args.kind) {
            throw new ToolError(Code.REQUEST_FAILED, 'create needs a name and a kind.');
          }
          const created = await call(base, {
            method: 'POST',
            body: {
              kind: args.kind,
              name: args.name,
              // Absent, the API decides: a script in a series files it on the
              // show (ezquill epic #47), anything else on the project.
              ...(args.owner ? { owner: args.owner } : {}),
              ...(args.description ? { description: args.description } : {}),
              ...(args.tags ? { tags: args.tags } : {}),
              // A profile written by anything other than a person goes in the
              // authored namespace, same as the per-kind form in the app. The
              // engine owns the top level; writing there would make an invented
              // value indistinguishable from an imported one.
              ...(args.profile ? { profile: { authored: args.profile } } : {}),
              ...(args.production ? { metadata: withProduction({}, args.production) } : {}),
            },
          });
          return { created: summarise(created) };
        }

        case 'update': {
          requireEntity(args);
          // PATCH REPLACES `profile` — the repository writes `profile = $n`
          // with no merge, and nothing server-side objects. So the whole blob
          // is rebuilt from the row that was read: the engine's keys at the top
          // level, the writer's under `authored`, and this change layered onto
          // the authored half. Sending only the new keys would erase both.
          //
          // `metadata` is assigned the same way, and holds the bible import's
          // key and rules beside the production layer, so it is rebuilt too.
          if (args.production && 'rules' in args.production) {
            // The compiler reads an entity's rules from its bible, where
            // add_rule writes them; a `rules` key here would be stored and
            // never read (ezquill #432).
            throw new ToolError(
              Code.REQUEST_FAILED,
              'rules are not a production field. Use manage_production add_rule with entityId.'
            );
          }
          const current =
            args.profile || args.production ? await call(`${base}/${args.entityId}`) : null;
          const profile = args.profile ? withAuthoredProfile(current?.profile, args.profile) : undefined;

          const updated = await asShared(() => call(`${base}/${args.entityId}`, {
            method: 'PATCH',
            body: {
              ...(args.name ? { name: args.name } : {}),
              ...(args.description !== undefined ? { description: args.description } : {}),
              ...(args.tags ? { tags: args.tags } : {}),
              ...(profile ? { profile } : {}),
              ...(args.production
                ? { metadata: withProduction(current?.metadata, args.production) }
                : {}),
            },
          }));
          return { updated: summarise(updated) };
        }

        case 'relate': {
          requireEntity(args);
          if (!args.toEntityId || !args.relationKind) {
            throw new ToolError(Code.REQUEST_FAILED, 'relate needs toEntityId and relationKind.');
          }
          // The path entity is always the FROM end — the handler overwrites
          // fromEntityId with it regardless of the body, so sending one would
          // be a lie that happened to work.
          const relation = await asShared(() => call(`${base}/${args.entityId}/relations`, {
            method: 'POST',
            body: {
              toEntityId: args.toEntityId,
              kind: args.relationKind,
              ...(args.inverseKind ? { inverseKind: args.inverseKind } : {}),
            },
          }));
          return { related: { id: relation.id, kind: relation.kind, to: args.toEntityId } };
        }

        case 'unrelate':
          requireEntity(args);
          if (!args.relationId) {
            throw new ToolError(Code.REQUEST_FAILED, 'unrelate needs a relationId.');
          }
          await asShared(() => call(`${base}/${args.entityId}/relations/${args.relationId}`, { method: 'DELETE' }));
          return { unrelated: args.relationId };

        case 'delete':
          requireEntity(args);
          await asShared(() => call(`${base}/${args.entityId}`, { method: 'DELETE' }));
          return {
            deleted: args.entityId,
            note: 'Soft deleted. Its links to scenes are kept so a restore is complete, but it is out of every cast while deleted.',
          };

        case 'restore':
          requireEntity(args);
          await asShared(() => call(`${base}/${args.entityId}/restore`, { method: 'POST', body: {} }));
          return { restored: args.entityId };

        case 'set_state': {
          requireEntity(args);
          const changes = args.state && typeof args.state === 'object' ? args.state : null;
          if (!changes || !STATE_FIELDS.some((k) => k in changes)) {
            throw new ToolError(
              Code.REQUEST_FAILED,
              `set_state needs a state with at least one of ${STATE_FIELDS.join(', ')}.`
            );
          }
          // The record ASSIGNS: a field the PUT leaves out is cleared. So the
          // whole record is rebuilt from the one read, and only the fields
          // named here change (withEncounter's discipline).
          const path = `${base}/${args.entityId}/state`;
          const current = await call(path);
          const saved = await call(path, { method: 'PUT', body: withCampaignState(current, changes) });
          return {
            entityId: args.entityId,
            campaignState: readCampaignState(saved),
            note: "This campaign's record only: the entity itself, and every other campaign's record, are unchanged.",
          };
        }

        default:
          throw new ToolError(Code.REQUEST_FAILED, `Unknown action: ${action}`);
      }
    },
  },

  {
    name: 'manage_cast',
    description:
      'Record that a character, place or note belongs to a scene — who is present, ' +
      'whose point of view it is, where it happens, what it cites.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        action: { type: 'string', enum: ['link', 'unlink'] },
        nodeId: { type: 'string' },
        entityId: { type: 'string' },
        role: {
          type: 'string',
          description:
            'pov, present, setting, mentioned, referenced, cited, sourced. In a shot, background: extras ' +
            'described in the prompt but not counted as cast, not in ANTI-MERGE and not told to keep quiet.',
        },
      },
      required: ['projectId', 'action', 'nodeId', 'entityId', 'role'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false },

    async handler({ projectId, action, nodeId, entityId, role }) {
      // The per-entity endpoint, which ADDS. Never the collection PUT, which
      // replaces the whole cast: using that would mean reading every existing
      // link and sending it back, and silently dropping any role this tool did
      // not know to carry — `mentioned` and `cited` are the ones that would go.
      // The endpoint that only adds cannot lose anything.
      //
      // `data` is deliberately not exposed: the handler types it as []byte, so
      // on the wire it is a base64 string rather than an object, which is a
      // trap for any JSON-shaped caller and buys nothing here.
      const path = `/projects/${projectId}/nodes/${nodeId}/entities/${entityId}`;

      if (action === 'link') {
        const link = await call(path, { method: 'PUT', body: { role } });
        return { linked: { nodeId, entityId, role: link?.role ?? role } };
      }

      // The role is part of the key `(node_id, entity_id, role)`, so unlinking
      // needs it: a character can be both the point of view and present.
      await call(`${path}?role=${encodeURIComponent(role)}`, { method: 'DELETE' });
      return { unlinked: { nodeId, entityId, role } };
    },
  },
];

function requireEntity(args) {
  if (!args.entityId) {
    throw new ToolError(Code.REQUEST_FAILED, `${args.action} needs an entityId.`);
  }
}

const summarise = (e) => ({
  id: e.id,
  name: e.name,
  kind: e.kind,
  description: e.description || undefined,
  tags: e.tags ?? [],
  profile: resolveProfile(e.profile),
  ...production(e.metadata),
});

/** Only when there is something to say, so a novel's entities read as before. */
const production = (metadata) => {
  const resolved = resolveProduction(metadata);
  return Object.keys(resolved).length > 0 ? { production: resolved } : {};
};
