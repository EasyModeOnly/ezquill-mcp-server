/**
 * A campaign's Journal, as the DM sees it (ezquill T:994, epic E:78): what the
 * players have been told, by session or by the person, place or thing it was
 * about, with the proposals still waiting for the DM marked as such.
 *
 * The DM's side only. It reads GET /reveals, never /play: what a player sees
 * is the player's own surface, and this connector acts for the DM alone. So a
 * secret here is the DM's to read, and the `told` items are exactly the
 * snapshot that was (or, for a proposal, would be) shown.
 */
import { call } from '../lib/api.js';

const BETWEEN = 'Between sessions';

export const tools = [
  {
    name: 'get_journal',
    description:
      "A 5e-compatible campaign's Journal as the DM sees it: what the players have been told, " +
      'grouped by session or by the person, place or thing it was about. Pending proposals ' +
      '(status "proposed") have NOT been shown to anyone; the DM confirms or discards them in ' +
      'ezQuill. Also lists the players, for propose_reveal.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        groupBy: {
          type: 'string',
          enum: ['session', 'target'],
          description: 'Default session. "target" groups by the entry each reveal names.',
        },
        status: {
          type: 'string',
          enum: ['proposed', 'shown'],
          description: 'Only pending proposals, or only what was shown. Omit for both.',
        },
        targetType: { type: 'string', enum: ['entity', 'node', 'event', 'note'] },
        targetId: { type: 'string', description: 'With targetType: only reveals of this entry.' },
      },
      required: ['projectId'],
    },
    annotations: { readOnlyHint: true },

    async handler({ projectId, groupBy = 'session', status, targetType, targetId }) {
      const [body, players] = await Promise.all([
        call(`/projects/${projectId}/reveals`, { query: { status, targetType, targetId } }),
        // The players are a convenience for proposing to one of them; failing
        // to read them must not cost the DM the journal they asked for.
        call(`/projects/${projectId}/players`).catch(() => null),
      ]);
      const reveals = body?.reveals ?? [];
      const labels = await targetLabels(projectId, reveals);
      const entries = reveals.map((r) => entry(r, labels));

      const pending = entries.filter((e) => e.status === 'proposed').length;
      return {
        groupBy,
        counts: {
          shown: entries.filter((e) => e.status === 'shown').length,
          proposed: pending,
          retracted: entries.filter((e) => e.status === 'retracted').length,
        },
        ...(pending > 0
          ? {
              pendingNote:
                `${pending} proposed reveal${pending === 1 ? ' has' : 's have'} not been shown to anyone. ` +
                'Only the DM can show one, in ezQuill: on the entry, What the party knows → Review and reveal…',
            }
          : {}),
        groups: groupBy === 'target' ? byTarget(entries) : bySession(entries),
        players: (players?.players ?? []).map((p) => ({ id: p.userId, name: p.name || undefined })),
      };
    },
  },
];

/** One reveal, flattened for an agent. */
export function entry(r, labels = new Map()) {
  const content = r.content ?? {};
  const status = r.retractedAt ? 'retracted' : r.status;
  return {
    id: r.id,
    status,
    ...(status === 'proposed' ? { pending: 'not shown to anyone yet' } : {}),
    audience: r.audience === 'player' ? { player: r.playerName || r.playerId, playerId: r.playerId } : 'the party',
    target: {
      type: r.targetType,
      id: r.targetId ?? undefined,
      label: labelFor(r, labels),
    },
    session: r.sessionTitle ?? BETWEEN,
    sessionId: r.sessionNodeId ?? undefined,
    // The snapshot: exactly what the audience read, or would read. Each item's
    // layer says whether it was the DM's secret.
    told: (content.items ?? []).map((i) => ({ key: i.key, layer: i.layer, value: i.value })),
    note: r.note || undefined,
    proposedAt: r.status === 'proposed' ? r.createdAt : undefined,
    revealedAt: r.revealedAt ?? undefined,
    retractedAt: r.retractedAt ?? undefined,
  };
}

function bySession(entries) {
  const groups = new Map();
  for (const e of entries) {
    const key = e.sessionId ?? '';
    if (!groups.has(key)) groups.set(key, { session: e.session, sessionId: e.sessionId, reveals: [] });
    groups.get(key).reveals.push(e);
  }
  return [...groups.values()];
}

function byTarget(entries) {
  const groups = new Map();
  for (const e of entries) {
    const key = `${e.target.type}:${e.target.id ?? e.id}`;
    if (!groups.has(key)) groups.set(key, { target: e.target, reveals: [] });
    const { target, ...rest } = e;
    groups.get(key).reveals.push(rest);
  }
  return [...groups.values()];
}

/** The snapshot's own name or title, when the DM revealed it. */
function snapshotName(r) {
  const item = (r.content?.items ?? []).find((i) => i.key === 'name' || i.key === 'title');
  return typeof item?.value === 'string' ? item.value : undefined;
}

function labelFor(r, labels) {
  if (r.targetType === 'note') return 'A note to the table';
  if (!r.targetId) return 'Deleted since';
  return labels.get(`${r.targetType}:${r.targetId}`) ?? snapshotName(r) ?? `An untitled ${r.targetType}`;
}

/**
 * Names the entries the reveals point at, read as they are NOW. A reveal that
 * told only a secret has no name in its snapshot, and the DM still needs to
 * know whom it was about. Every lookup is best-effort: a missing label falls
 * back to the snapshot's, never fails the journal.
 */
async function targetLabels(projectId, reveals) {
  const labels = new Map();
  const wanted = new Map();
  for (const r of reveals) {
    if (r.targetId && r.targetType !== 'note') wanted.set(`${r.targetType}:${r.targetId}`, r);
  }
  const needsEvents = [...wanted.values()].some((r) => r.targetType === 'event');
  const events = needsEvents
    ? await call(`/projects/${projectId}/timeline-events`).catch(() => null)
    : null;
  for (const e of events?.events ?? []) {
    if (e.data?.title) labels.set(`event:${e.id}`, e.data.title);
  }

  await Promise.all(
    [...wanted.values()]
      .filter((r) => r.targetType !== 'event')
      .map(async (r) => {
        const path =
          r.targetType === 'entity'
            ? `/projects/${projectId}/entities/${r.targetId}`
            : `/projects/${projectId}/nodes/${r.targetId}`;
        const row = await call(path).catch(() => null);
        const name = row?.name ?? row?.title;
        if (name) labels.set(`${r.targetType}:${r.targetId}`, name);
      })
  );
  return labels;
}
