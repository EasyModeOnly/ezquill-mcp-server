/**
 * Changing worlds (ezquill E:76, T:1014): making a setting, attaching it to a
 * campaign, and the world's own characters, places and factions. A
 * campaign's record of one of them (dead HERE) is manage_entity set_state,
 * not this: it needs only a campaign role and changes nothing another table
 * reads. See lib/worlds.js for the rules.
 */
import { call } from '../lib/api.js';
import { ToolError, Code } from '../lib/errors.js';
import { resolveProfile, withAuthoredProfile } from '../lib/profile.js';
import { WORLD_ENTITY_KINDS, explainAttachRefusal, explainWorldRefusal, summariseWorld } from '../lib/worlds.js';

export const tools = [
  {
    name: 'manage_world',
    description:
      "A world's own people, places and things, which every campaign attaching it shares. " +
      'create makes a setting; attach / detach it to a campaign (campaign owner only; a detach ' +
      "is refused while scenes still use its entries, and names them). create_entity, " +
      'update_entity, delete_entity, restore_entity need owner or editor on the WORLD; a ' +
      "campaign role only reads. What happened to an entry in ONE campaign is manage_entity set_state.",
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['create', 'attach', 'detach', 'create_entity', 'update_entity', 'delete_entity', 'restore_entity'],
        },
        worldId: { type: 'string', description: 'Required by everything except create.' },
        projectId: { type: 'string', description: 'For attach and detach: the campaign.' },
        entityId: { type: 'string', description: 'For update_entity, delete_entity, restore_entity.' },
        kind: { type: 'string', enum: WORLD_ENTITY_KINDS, description: 'For create_entity.' },
        name: { type: 'string', description: "The world's name (create) or the entry's." },
        description: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
        profile: {
          type: 'object',
          description:
            "Kind-specific fields — role, age, occupation, notes. Merged with what is there; " +
            "existing values are never dropped.",
        },
      },
      required: ['action'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false },

    async handler(args) {
      const { action, worldId, projectId, entityId } = args;
      if (action !== 'create' && !worldId) {
        throw new ToolError(Code.REQUEST_FAILED, `${action} needs a worldId.`);
      }
      const base = `/worlds/${worldId}/entities`;
      // On a 403 only: is it the WORLD role that fell short?
      const asWorldWrite = (run) => explainWorldRefusal(run, async () => worldId, call);

      switch (action) {
        case 'create': {
          if (!args.name) throw new ToolError(Code.REQUEST_FAILED, 'create needs a name.');
          const world = await call('/worlds', {
            method: 'POST',
            body: { name: args.name, ...(args.description ? { description: args.description } : {}) },
          });
          return { created: summariseWorld(world) };
        }

        case 'attach':
        case 'detach': {
          if (!projectId) throw new ToolError(Code.REQUEST_FAILED, `${action} needs a projectId (the campaign).`);
          await explainAttachRefusal(
            () => call(`/projects/${projectId}/worlds/${worldId}`, { method: action === 'attach' ? 'PUT' : 'DELETE' }),
            projectId,
            call
          );
          return action === 'attach'
            ? {
                attached: { projectId, worldId },
                note: "The world's entries now appear in the campaign's list_entities, marked owner \"world\".",
              }
            : { detached: { projectId, worldId } };
        }

        case 'create_entity': {
          if (!args.name || !args.kind) {
            throw new ToolError(Code.REQUEST_FAILED, 'create_entity needs a name and a kind.');
          }
          // No `owner`: the API refuses one here, since an entry made in a
          // world is the world's. The profile goes in the authored namespace,
          // as manage_entity writes it.
          const created = await asWorldWrite(() =>
            call(base, {
              method: 'POST',
              body: {
                kind: args.kind,
                name: args.name,
                ...(args.description ? { description: args.description } : {}),
                ...(args.tags ? { tags: args.tags } : {}),
                ...(args.profile ? { profile: { authored: args.profile } } : {}),
              },
            })
          );
          return { created: summarise(created, worldId) };
        }

        case 'update_entity': {
          requireEntity(args);
          // PATCH REPLACES `profile`, as on a campaign's entity: rebuild it
          // from the row that was read, or the other fields are erased.
          const current = args.profile ? await call(`${base}/${entityId}`) : null;
          const updated = await asWorldWrite(() =>
            call(`${base}/${entityId}`, {
              method: 'PATCH',
              body: {
                ...(args.name ? { name: args.name } : {}),
                ...(args.description !== undefined ? { description: args.description } : {}),
                ...(args.tags ? { tags: args.tags } : {}),
                ...(args.kind ? { kind: args.kind } : {}),
                ...(args.profile ? { profile: withAuthoredProfile(current?.profile, args.profile) } : {}),
              },
            })
          );
          return { updated: summarise(updated, worldId) };
        }

        case 'delete_entity':
          requireEntity(args);
          await asWorldWrite(() => call(`${base}/${entityId}`, { method: 'DELETE' }));
          return {
            deleted: entityId,
            note: 'Soft deleted from the world, so out of every campaign using it. Its links are kept; restore_entity brings it back whole.',
          };

        case 'restore_entity':
          requireEntity(args);
          await asWorldWrite(() => call(`${base}/${entityId}/restore`, { method: 'POST', body: {} }));
          return { restored: entityId };

        default:
          throw new ToolError(Code.REQUEST_FAILED, `Unknown action: ${action}`);
      }
    },
  },
];

function requireEntity(args) {
  if (!args.entityId) throw new ToolError(Code.REQUEST_FAILED, `${args.action} needs an entityId.`);
}

const summarise = (e, worldId) => ({
  id: e.id,
  name: e.name,
  kind: e.kind,
  worldId: e.worldId ?? worldId,
  description: e.description || undefined,
  tags: e.tags ?? [],
  profile: resolveProfile(e.profile),
});
