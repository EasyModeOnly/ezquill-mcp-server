/**
 * Reading worlds (ezquill E:76, T:1014): the settings a person can read, the
 * ones a campaign attaches, and a world's entries by kind. See lib/worlds.js
 * for what a world is and the rules around it.
 */
import { call, callPaged } from '../lib/api.js';
import { resolveProfile } from '../lib/profile.js';
import { groupByKind, isSetting, requireSetting, summariseWorld, canWriteWorld } from '../lib/worlds.js';

export const tools = [
  {
    name: 'get_world',
    description:
      'Worlds: settings whose characters, places and factions campaigns share. No arguments: ' +
      'every world you can read. projectId: the worlds that campaign attaches. worldId: one ' +
      "world and its entries by kind, and the campaigns using it. worldId + entityId: one entry, " +
      "with each campaign's status for it. A campaign's own record of an entry is on get_entity.",
    inputSchema: {
      type: 'object',
      properties: {
        worldId: { type: 'string' },
        projectId: { type: 'string', description: 'A campaign: list the worlds it attaches.' },
        entityId: { type: 'string', description: 'With worldId: one of its entries in full.' },
        kind: {
          type: 'string',
          description: 'With worldId: only this kind (character, location, faction, item, monster, …).',
        },
        search: { type: 'string', description: 'With worldId: match against the name.' },
      },
    },
    annotations: { readOnlyHint: true },

    async handler({ worldId, projectId, entityId, kind, search }) {
      if (!worldId) {
        const { worlds } = projectId ? await call(`/projects/${projectId}/worlds`) : await call('/worlds');
        // A character library is a world row too, and not a setting: left out,
        // as the app leaves it out.
        return { worlds: (worlds ?? []).filter(isSetting).map(summariseWorld) };
      }

      const world = await call(`/worlds/${worldId}`);
      requireSetting(world);
      const base = `/worlds/${worldId}/entities`;

      if (entityId) {
        const [entity, relations, campaigns] = await Promise.all([
          call(`${base}/${entityId}`),
          call(`${base}/${entityId}/relations`).catch(() => null),
          call(`${base}/${entityId}/campaigns`).catch(() => null),
        ]);
        const rels = Array.isArray(relations) ? relations : relations?.relations ?? [];
        return {
          world: { id: world.id, name: world.name, role: world.role, canEdit: canWriteWorld(world.role) },
          entity: {
            id: entity.id,
            name: entity.name,
            kind: entity.kind,
            description: entity.description || undefined,
            tags: entity.tags ?? [],
            profile: resolveProfile(entity.profile),
            relations: rels.map((r) => ({
              kind: r.kind,
              entityId: r.entity?.id,
              name: r.entity?.name,
              entityKind: r.entity?.kind,
              outgoing: r.outgoing,
            })),
            // Each campaign's own record: dead in one, alive in another. Null
            // status is "nothing recorded", which is not "alive".
            campaigns: (campaigns ?? []).map((c) => ({
              projectId: c.projectId,
              title: c.title,
              status: c.status ?? null,
              appearanceCount: c.appearanceCount ?? 0,
            })),
          },
        };
      }

      const [entities, campaigns] = await Promise.all([
        callPaged(base, 'entities', { kind, search, limit: 1000 }),
        call(`/worlds/${worldId}/projects`).catch(() => null),
      ]);
      return {
        world: summariseWorld(world),
        entries: groupByKind(entities),
        campaigns: (campaigns ?? []).map((c) => ({ projectId: c.id, title: c.title, status: c.status })),
      };
    },
  },
];
