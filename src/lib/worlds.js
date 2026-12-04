/**
 * Worlds in the connector (ezquill epic E:76, T:1014).
 *
 * A WORLD is a setting any number of campaigns attach. Its characters, places,
 * factions and items are the world's: every campaign attaching it reads the
 * same row, and only people with a role on the WORLD (owner or editor) may
 * change one. What happens to one of them at a single table — dead here,
 * hostile there — is that campaign's own record (the "campaign state"), kept
 * beside the row and never merged into it, so it reaches neither the world nor
 * another campaign.
 *
 * Three rules the API enforces, which every tool here has to say rather than
 * leave an agent to discover from a bare 403:
 *  - A campaign role never writes a world's entity; a world role does.
 *  - Only a campaign's owner attaches or detaches a world.
 *  - A detach is refused while the campaign still uses the world's entries,
 *    and the refusal names them (`details.inUse`).
 *
 * A world of kind `library` is a person's character library (E:77): the same
 * row underneath, but not a setting, and not this task's. It is left out of
 * every listing here, as the app leaves it out (`kind === 'setting'`).
 */
import { ToolError, Code } from './errors.js';

/** The kinds the API lets a world hold (worlds.service.ts WORLD_KINDS). */
export const WORLD_ENTITY_KINDS = [
  'character', 'location', 'faction', 'item', 'monster', 'spell', 'magic_item', 'worldbuilding',
];

/** Roles that may change a world's entities (access.Write). */
const WORLD_WRITERS = new Set(['owner', 'editor']);

export const canWriteWorld = (role) => WORLD_WRITERS.has(role);

/** A setting, as opposed to a character library. */
export const isSetting = (world) => world?.kind !== 'library';

export const summariseWorld = (w) => ({
  id: w.id,
  name: w.name,
  description: w.description || undefined,
  // The caller's role on the world; viewer for someone who reaches it only
  // through a campaign using it.
  role: w.role,
  canEdit: canWriteWorld(w.role),
  entityCount: w.entityCount ?? 0,
  campaignCount: w.campaignCount ?? 0,
});

export const summariseWorldEntity = (e) => ({
  id: e.id,
  name: e.name,
  description: e.description || undefined,
  tags: e.tags ?? [],
  // Across the campaigns the caller can open, not one campaign's.
  appearanceCount: e.appearanceCount ?? 0,
});

/** `{ character: [...], location: [...] }`, each by name. */
export function groupByKind(entities) {
  const out = {};
  for (const e of [...entities].sort((a, b) => String(a.name).localeCompare(String(b.name)))) {
    (out[e.kind] ??= []).push(summariseWorldEntity(e));
  }
  return out;
}

/**
 * Who an entity in a campaign's list belongs to, as a reader needs to know it:
 * the campaign itself (`project`), its series, an attached world, or — a world
 * id that is not an attached world — a player's own character seated at the
 * table, which comes from their library. `attached` is the set of attached
 * world ids, or null when it could not be read (then every world id reads as
 * a world, which is the commoner case).
 */
export function ownership(entity, attached) {
  if (entity.worldId) {
    if (attached && !attached.has(entity.worldId)) return { owner: 'player' };
    return { owner: 'world', worldId: entity.worldId, worldName: entity.worldName || undefined };
  }
  return { owner: entity.seriesId ? 'series' : 'project' };
}

/** The four fields of a campaign's record of an entity. */
export const STATE_FIELDS = ['status', 'attitude', 'whereNow', 'notes'];

/**
 * The WHOLE campaign state to PUT, rebuilt from the one read.
 *
 * The API ASSIGNS the record: a field the body leaves out is cleared, and an
 * empty record deletes it. So a change to one field must carry every other
 * field as it was read — the discipline `withEncounter` keeps for an
 * encounter. In `changes`, null or "" clears that field; a key not given keeps
 * the stored value.
 *
 * @param {object|null} current the record as read (null: nothing recorded)
 * @param {object} changes
 */
export function withCampaignState(current, changes) {
  const out = {};
  for (const key of STATE_FIELDS) {
    const value = key in changes ? changes[key] : current?.[key];
    out[key] = value === undefined || value === '' ? null : value;
  }
  // notes is a plain string on the API side, never null.
  out.notes = out.notes ?? '';
  return out;
}

/** Read the state off a record the API returned, without `updatedAt` noise. */
export function readCampaignState(state) {
  if (!state || typeof state !== 'object') return null;
  const out = {};
  for (const key of STATE_FIELDS) {
    if (state[key] !== undefined && state[key] !== null && state[key] !== '') out[key] = state[key];
  }
  if (Object.keys(out).length === 0) return null;
  if (state.updatedAt) out.updatedAt = state.updatedAt;
  return out;
}

const isForbidden = (err) => err?.detail?.status === 403 && err?.body?.error?.code !== 'plan_limit';

/**
 * Run a write to a world's entity, and say plainly when it failed for want of
 * a role on the WORLD.
 *
 * The API's 403 carries code `forbidden` for both a role that falls short and
 * a connection without the write scope, and those need opposite fixes. So on a
 * 403 only, the world is read to see the caller's role: one that cannot write
 * is ROLE_REQUIRED; one that can leaves the original error (a scope refusal)
 * standing. A working call costs nothing extra.
 *
 * @param {() => Promise<any>} run
 * @param {() => Promise<string|null|undefined>} worldIdOf resolves the world, read only on a 403
 * @param {(path: string) => Promise<any>} read
 */
export async function explainWorldRefusal(run, worldIdOf, read) {
  try {
    return await run();
  } catch (err) {
    if (!isForbidden(err)) throw err;
    let world;
    try {
      const worldId = await worldIdOf();
      if (!worldId) throw err;
      world = await read(`/worlds/${worldId}`);
    } catch {
      throw err;
    }
    if (!world || canWriteWorld(world.role)) throw err;
    throw new ToolError(
      Code.ROLE_REQUIRED,
      `"${world.name}" is a world, and only its owner or an editor can change its people and places. ` +
        `You are ${world.role ? `a ${world.role}` : 'not a member'} on it. A campaign's own record ` +
        'of the entity (manage_entity set_state) needs only a campaign role.',
      { needs: 'world_editor', role: world.role ?? null, worldId: world.id, worldName: world.name }
    );
  }
}

/**
 * Run an attach or detach, and turn its two refusals into codes: a role short
 * of the campaign's owner (ROLE_REQUIRED, checked by reading the project on a
 * 403 only), and a detach blocked by entries still in use (WORLD_IN_USE, with
 * the API's own list of them and their scenes).
 */
export async function explainAttachRefusal(run, projectId, read) {
  try {
    return await run();
  } catch (err) {
    if (err?.detail?.status === 409) {
      const inUse = readInUse(err.body);
      if (inUse) {
        throw new ToolError(
          Code.WORLD_IN_USE,
          `${err.message} In use: ${inUse.map(describeInUse).join('; ')}.`,
          { inUse }
        );
      }
      throw err;
    }
    if (!isForbidden(err)) throw err;
    // A project carries its owner (`author`), not the caller's role, so the
    // caller is read too: not the owner is the refusal; the owner refused is
    // something else (a scope), and the original error stands.
    let project, me;
    try {
      [project, me] = await Promise.all([read(`/projects/${projectId}`), read('/me', { root: true })]);
    } catch {
      throw err;
    }
    if (!project?.author || !me?.id || project.author === me.id) throw err;
    throw new ToolError(
      Code.ROLE_REQUIRED,
      `Only the owner of "${project.title}" can attach or detach a world; you are a collaborator on it.`,
      { needs: 'campaign_owner', projectId }
    );
  }
}

/** The entries a refused detach names, or null when the body has none. */
export function readInUse(body) {
  const list = body?.error?.details?.inUse;
  if (!Array.isArray(list)) return null;
  return list
    .filter((u) => u && typeof u.entityId === 'string')
    .map((u) => ({
      entityId: u.entityId,
      name: u.name,
      kind: u.kind,
      scenes: (Array.isArray(u.scenes) ? u.scenes : []).map((s) => ({ nodeId: s.nodeId, title: s.title })),
      links: u.links ?? 0,
      relations: u.relations ?? 0,
      state: Boolean(u.state),
      storyThreads: u.storyThreads ?? 0,
    }));
}

function describeInUse(u) {
  const why = [];
  if (u.scenes.length > 0) why.push(`in ${u.scenes.map((s) => `"${s.title}"`).join(', ')}`);
  else if (u.links > 0) why.push(`${u.links} scene link${u.links === 1 ? '' : 's'}`);
  if (u.relations > 0) why.push(`${u.relations} relationship${u.relations === 1 ? '' : 's'}`);
  if (u.state) why.push("this campaign's record of it");
  if (u.storyThreads > 0) why.push(`${u.storyThreads} story thread${u.storyThreads === 1 ? '' : 's'}`);
  return `${u.name} (${why.join(', ') || 'in use'})`;
}

/** Refuse a character library where a setting is meant. */
export function requireSetting(world) {
  if (!isSetting(world)) {
    throw new ToolError(
      Code.REQUEST_FAILED,
      `"${world.name}" is a character library, not a setting; it is not read or changed through worlds.`,
      { worldId: world.id }
    );
  }
}
