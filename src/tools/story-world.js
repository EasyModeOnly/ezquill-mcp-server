import { call, callPaged } from '../lib/api.js';
import { resolveProfile } from '../lib/profile.js';
import { resolveProduction } from '../lib/production.js';
import { readEntityTemplates } from '../lib/entity-templates.js';
import { ownership, readCampaignState } from '../lib/worlds.js';

export const tools = [
  {
    name: 'list_entities',
    description:
      "The project's story world: characters, locations, factions, items, and research " +
      'notes. Filter by kind, by tag, or by which scene they appear in. Also reports ' +
      '`templates`: kinds and fields this project defines beyond the built-in ones. In a ' +
      'campaign with a world attached, `owner` says whose each is ("world" or the campaign\'s ' +
      'own "project"), and `campaignState` what this campaign recorded about it.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        kind: {
          type: 'string',
          description: 'character, location, faction, item, source, term, research, …',
        },
        tag: { type: 'string' },
        search: { type: 'string', description: 'Match against the name.' },
        appearsInNode: {
          type: 'string',
          description: 'Only entities linked to this node.',
        },
        role: {
          type: 'string',
          description:
            'Used with appearsInNode: pov, present, setting, mentioned, cited. ' +
            'Together these answer "who is the POV of this scene".',
        },
        owner: {
          type: 'string',
          enum: ['project', 'series', 'world'],
          description: 'Only the project\'s own, its series\', or its attached worlds\' entities.',
        },
      },
      required: ['projectId'],
    },
    annotations: { readOnlyHint: true },

    async handler({ projectId, kind, tag, search, appearsInNode, role, owner }) {
      const [entities, project] = await Promise.all([
        callPaged(`/projects/${projectId}/entities`, 'entities', {
          kind,
          tag,
          search,
          appearsInNode,
          role,
          owner,
          limit: 1000,
        }),
        // The templates are a nicety on a listing: a failure to read the
        // project must not cost the caller the story world it asked for.
        call(`/projects/${projectId}`).catch(() => null),
      ]);
      const templates = readEntityTemplates(project?.metadata);
      // Whose each entity is, said only where it can differ: a campaign with
      // a world's (or a seated player's) entities in its list. A novel's list
      // reads as it always did.
      const mixed = entities.some((e) => e.worldId);
      const attached = mixed ? await attachedWorlds(projectId) : null;

      return {
        ...(Object.keys(templates).length > 0 ? { templates } : {}),
        entities: entities.map((e) => {
          const state = readCampaignState(e.campaignState);
          return {
            id: e.id,
            name: e.name,
            kind: e.kind,
            ...(mixed ? ownership(e, attached) : {}),
            description: e.description || undefined,
            tags: e.tags ?? [],
            appearanceCount: e.appearanceCount ?? 0,
            relationCount: e.relationCount ?? 0,
            ...(state ? { campaignState: state } : {}),
          };
        }),
      };
    },
  },

  {
    name: 'get_entity',
    description:
      'One character, place or note in full: its profile, who and what it is connected ' +
      'to, and every scene it appears in. A world\'s entity says so (`owner: "world"`, and ' +
      'whether you can edit it); `campaignState` is this campaign\'s own record of it.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        entityId: { type: 'string' },
      },
      required: ['projectId', 'entityId'],
    },
    annotations: { readOnlyHint: true },

    async handler({ projectId, entityId }) {
      const base = `/projects/${projectId}/entities/${entityId}`;
      const [entity, relations, appearances, project, show] = await Promise.all([
        call(base),
        call(`${base}/relations`).catch(() => null),
        call(`${base}/appearances`).catch(() => null),
        call(`/projects/${projectId}`).catch(() => null),
        // The kind registry is the web app's TypeScript, so the shipped kinds'
        // fields come from it rather than from a copy here (ezquill #439).
        call('/api/video/production', { app: true, query: { projectId, scope: 'show' } }).catch(() => null),
      ]);
      // The fields the entity's kind takes — shipped, or added by the project —
      // so an agent knows which keys go in profile and which in production.
      const shipped = show?.show?.entityKinds?.find((k) => k.kind === entity.kind);
      const projectTemplate = readEntityTemplates(project?.metadata)[entity.kind];
      const template = shipped
        ? { label: shipped.label, fields: shipped.fields, productionFields: shipped.productionFields }
        : projectTemplate;
      const production = resolveProduction(entity.metadata);
      const profile = resolveProfile(entity.profile);
      const warnings = shadowedProductionKeys(profile, production, template?.productionFields ?? []);
      // A world's entity is read here and changed only by the world's people
      // (manage_world), so say whose it is and whether this caller may.
      let world = {};
      if (entity.worldId) {
        const worlds = await call(`/projects/${projectId}/worlds`).catch(() => null);
        const attached = worlds ? new Set(worlds.worlds?.map((w) => w.id)) : null;
        world = ownership(entity, attached);
        const role = worlds?.worlds?.find((w) => w.id === entity.worldId)?.role;
        if (world.owner === 'world' && role) world.canEdit = role === 'owner' || role === 'editor';
      }
      const state = readCampaignState(entity.campaignState);

      return {
        id: entity.id,
        name: entity.name,
        kind: entity.kind,
        ...world,
        ...(state ? { campaignState: state } : {}),
        description: entity.description || undefined,
        tags: entity.tags ?? [],
        // Resolved, so a caller cannot read the imported value over the
        // writer's edit. See lib/profile.js — the rule otherwise lives only in
        // the web app, and reading the raw blob fails silently.
        profile,
        ...(template
          ? {
              template: {
                label: template.label,
                fields: template.fields,
                productionFields: template.productionFields,
              },
            }
          : {}),
        // What the video generator draws it from, resolved the same way: an
        // edit over the imported bible. Absent for anything with none.
        ...(Object.keys(production).length > 0 ? { production } : {}),
        // Its continuity rules, folded into the block each names when a shot
        // it is in compiles. origin absent = written by the bible import.
        ...(readRules(entity.metadata).length > 0 ? { rules: readRules(entity.metadata) } : {}),
        ...(warnings.length > 0 ? { warnings } : {}),
        // `kind` here is already the inverse when the edge points the other
        // way, so one directed row reads correctly from either end and this
        // needs no flipping: (Ana)-[parent_of]->(Bea) reads back on Bea as
        // "child_of Ana".
        relations: (relations?.relations ?? []).map((r) => ({
          kind: r.kind,
          entityId: r.entity?.id,
          name: r.entity?.name,
          entityKind: r.entity?.kind,
          outgoing: r.outgoing,
        })),
        appearances: (appearances?.appearances ?? []).map((a) => ({
          nodeId: a.nodeId,
          nodeTitle: a.nodeTitle,
          nodeType: a.nodeType,
          role: a.role,
        })),
      };
    },
  },
];

/** The ids of the worlds a project attaches, or null when they cannot be read. */
async function attachedWorlds(projectId) {
  const out = await call(`/projects/${projectId}/worlds`).catch(() => null);
  return out ? new Set((out.worlds ?? []).map((w) => w.id)) : null;
}

/** An entity's rules as stored on its bible. */
function readRules(metadata) {
  const bible = metadata && typeof metadata === 'object' ? metadata.bible : undefined;
  const rules = bible && Array.isArray(bible.rules) ? bible.rules : [];
  return rules
    .filter((r) => r && typeof r.block === 'string' && typeof r.text === 'string')
    .map((r) => ({
      block: r.block,
      text: r.text,
      ...(r.incident ? { incident: r.incident } : {}),
      ...(r.origin ? { origin: r.origin } : {}),
    }));
}

/**
 * Profile keys that share a name with a production field the compiler reads,
 * where the production value is missing or different (ezquill #439). A look
 * line in `profile` is never drawn: that is how a whole cast was imported
 * un-drawable, and nothing on screen said so.
 */
function shadowedProductionKeys(profile, production, productionFields) {
  const out = [];
  for (const { key } of productionFields) {
    const inProfile = profile?.[key];
    if (inProfile === undefined || inProfile === null || inProfile === '') continue;
    if (production[key] === undefined) {
      out.push(`profile.${key} is set but production.${key} is not: the prompt compiler reads only production. Move it with manage_entity update production.`);
    } else if (JSON.stringify(production[key]) !== JSON.stringify(inProfile)) {
      out.push(`profile.${key} differs from production.${key}; the compiler uses production.`);
    }
  }
  return out;
}
