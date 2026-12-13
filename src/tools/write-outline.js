/**
 * Changing the binder: its structure and its plan lines.
 *
 * One tool rather than seven, because they are one thing a writer does —
 * "reorganise my chapters" is not seven capabilities. The `action` says which.
 *
 * # What this tool deliberately CANNOT do
 *
 * It has no field for prose, and that is a safety property rather than a
 * scoping choice. `PATCH /nodes/{id}` accepts `content` and carries NO
 * `ifContentVersion`, so prose written through it replaces a collaborator's
 * work with no conflict check and no warning. Giving this tool a content field
 * would put the one unguarded write path in the hands of the caller least able
 * to notice. Prose goes through write_draft, which is guarded per paragraph.
 */
import { randomUUID } from 'node:crypto';
import { call } from '../lib/api.js';
import { ToolError, Code } from '../lib/errors.js';
import { addableLevelsFor, levelsFor } from '../lib/writing-types.js';
import { refuseUnmigrated, sectionBlocks } from '../lib/sections.js';
import { isBlock, ordinalOf } from '../lib/nodes.js';
import { hasParagraph, paragraphAt } from '../lib/paragraphs.js';
import { FRAME, descriptionDocument, isFrame, requireFrameHolder } from '../lib/frames.js';
import { PANEL } from '../lib/panels.js';
import {
  describeEncounter,
  encounterOf,
  isEncounter,
  nextEncounter,
  rateEncounter,
  resolveCombatants,
  withEncounter,
} from '../lib/encounters.js';

export const tools = [
  {
    name: 'manage_outline',
    description:
      'Change the structure of a project: add chapters, scenes or sections, rename ' +
      'them, move them, set their status, plan paragraphs, or change one paragraph\'s ' +
      'plan. Does not write prose — use write_draft for that. To OUTLINE a section, ' +
      'use add_lines: each line is a planned, unwritten paragraph saying what it is ' +
      'for, which the writer (or write_draft fill_plan) later writes. Never write an ' +
      'outline as prose with write_draft append — it counts as drafted text and the ' +
      'writer has to delete it. A section\'s thesis, purpose or angle goes in ' +
      'set_aim, and candidate titles in set_alternate_titles — never in a line or a ' +
      'paragraph. Numbers ("Ep. 3", "Shot 10A") are derived from position and shown ' +
      'beside the title: never type a number into a title. Use set_numbering to pin ' +
      'a number, split a node from the one before (10 → 10A/10B), or leave it out ' +
      'of the count. Storyboard frames are added and filled with manage_storyboard, ' +
      'and a comic\'s panels with manage_comic; move and delete either here like any ' +
      'other node. A frame added or moved here goes where add_frames puts one: under a ' +
      'scene, or a chapter written with no scenes. In a campaign, set_encounter sets who ' +
      'fights in an encounter node (SRD monsters by slug, the campaign\'s own monsters by ' +
      'id), its terrain and its treasure.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        action: {
          type: 'string',
          enum: ['add', 'add_lines', 'rename', 'move', 'set_status', 'set_plan', 'set_aim', 'set_alternate_titles', 'set_numbering', 'set_encounter', 'delete', 'restore'],
        },
        nodeId: {
          type: 'string',
          description:
            'The node to act on. Required by every action except add. For add_lines, the ' +
            'section, chapter, scene or post the lines go in. For set_plan, one PARAGRAPH ' +
            'of one — a section\'s own thesis is set_aim — or the section itself with `paragraph`.',
        },
        paragraph: {
          type: 'integer',
          minimum: 1,
          description:
            'For set_plan and delete: the paragraph\'s number in the section given as nodeId ' +
            '(¶N), as read_scene lists it, instead of the paragraph\'s own id. Numbers shift ' +
            'whenever a paragraph is added or removed: re-read the scene after any change.',
        },
        lines: {
          type: 'array',
          items: {
            oneOf: [
              { type: 'string' },
              {
                type: 'object',
                properties: {
                  line: { type: 'string' },
                  points: { type: 'array', items: { type: 'string' } },
                },
                required: ['line'],
              },
            ],
          },
          description:
            'For add_lines: one entry per paragraph, in order, appended after the section\'s ' +
            'existing paragraphs. A plan says what the paragraph must do ("Open on the ' +
            'ticket that was wrong"), not its finished wording. When ONE paragraph has to ' +
            'cover several things, pass { line, points } rather than a line per thing: ' +
            'points are sub-points of that paragraph, one level deep. All are created in ' +
            'one transaction.',
        },
        points: {
          type: 'array',
          items: { type: 'string' },
          description:
            'For set_plan: the paragraph\'s sub-points, replacing any already there. Omit ' +
            'to leave them unchanged; an empty array clears them.',
        },
        nodes: {
          type: 'array',
          description:
            'For add: the nodes to create, in order. All are created in one transaction.',
          items: {
            type: 'object',
            properties: {
              title: {
                type: 'string',
                description:
                  'The name, with NO number in it — ezQuill numbers nodes by position. ' +
                  'An empty string is allowed on a numbered level (an episode, a shot), ' +
                  'which is then called by its number until someone names it.',
              },
              nodeType: {
                type: 'string',
                description:
                  "A level from the project's writing type: chapter, scene, part, section, act, " +
                  'poem, post… or `group`, an unnumbered folder for things kept out of the ' +
                  'count ("Specials", "Unproduced scripts"). An unknown level is refused ' +
                  'with the allowed list. Use get_outline to see what this project already uses.',
              },
              parentId: {
                type: 'string',
                description: 'Omit to create at the top level of the project.',
              },
            },
            required: ['title'],
          },
        },
        title: {
          type: 'string',
          description:
            'For rename. No number in it. An empty string clears the title of a numbered ' +
            'node, which is then called by its number.',
        },
        pin: {
          type: 'string',
          description:
            'For set_numbering: a fixed number for this node ("S04", "0", "Pilot"), printed ' +
            'wherever it sits. It uses up no number, so its siblings count as though it ' +
            'were not there. Up to 12 characters.',
        },
        splitFromPrevious: {
          type: 'boolean',
          description:
            'For set_numbering: number this node as a split of the one before it — that ' +
            'one becomes 10A and this 10B — without renumbering anything after it.',
        },
        exclude: {
          type: 'boolean',
          description: 'For set_numbering: leave this node out of the count. Its children still number.',
        },
        clear: {
          type: 'boolean',
          description: 'For set_numbering: drop any override and number by position again.',
        },
        status: {
          type: 'string',
          description: 'For set_status: outline, draft, revision, complete, abandoned.',
        },
        plan: {
          type: 'string',
          description:
            "For set_plan: the one-line intention for a paragraph — what it is FOR, " +
            'not its text.',
        },
        aim: {
          type: 'string',
          description:
            'For set_aim: what this section (or post, chapter, scene) has to argue or do — ' +
            'a blog post\'s thesis, a scene\'s purpose, an article\'s angle. One or two ' +
            'sentences. Not a summary of what happens. An empty string clears it.',
        },
        alternateTitles: {
          type: 'array',
          items: { type: 'string' },
          description:
            'For set_alternate_titles: the COMPLETE list of candidate titles not in use, ' +
            'replacing any already there. Read get_outline first and include the ones to ' +
            'keep. An empty array clears them. The current title is never listed.',
        },
        combatants: {
          type: 'array',
          description:
            'For set_encounter: the COMPLETE list of who fights, replacing the list already ' +
            'there (read_scene first and include the ones to keep; an empty array clears it). ' +
            'Each is an SRD monster by its rules slug ({ monster: "goblin-warrior", count: 4 }) ' +
            'or one of the campaign\'s own monsters ({ entityId, count }). Each is checked and ' +
            'takes its name and challenge rating from what it resolves to; a creature that ' +
            'does not exist is refused. Omit to leave the combatants as they are.',
          items: {
            type: 'object',
            properties: {
              monster: { type: 'string' },
              entityId: { type: 'string' },
              count: { type: 'integer', minimum: 1 },
            },
          },
        },
        terrain: { type: 'string', description: 'For set_encounter. Omit to keep; an empty string clears.' },
        treasure: { type: 'string', description: 'For set_encounter. Omit to keep; an empty string clears.' },
        notes: { type: 'string', description: 'For set_encounter: short GM notes on the fight. Omit to keep; an empty string clears.' },
        parentId: { type: 'string', description: 'For move. Omit to move to the top level.' },
        order: {
          type: 'number',
          description:
            'For move or add: the position among siblings, as an absolute value rather ' +
            'than an index. Omit to append at the end; 0 puts it first.',
        },
      },
      required: ['projectId', 'action'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false },

    async handler(args) {
      const { projectId, action } = args;
      const base = `/projects/${projectId}/nodes`;

      // "Paragraph 4 of this section" becomes that paragraph's own id before
      // anything else reads nodeId, so set_plan and delete act on exactly the
      // block the writer sees as ¶4 (lib/paragraphs.js).
      if (hasParagraph(args)) {
        if (action !== 'set_plan' && action !== 'delete') {
          throw new ToolError(
            Code.REQUEST_FAILED,
            `\`paragraph\` is for set_plan and delete; ${action} does not take one.`
          );
        }
        requireNode(args);
        const block = paragraphAt(await sectionBlocks(projectId, args.nodeId), args.paragraph);
        args = { ...args, nodeId: block.id };
      }

      switch (action) {
        case 'add': {
          const wanted = args.nodes ?? [];
          if (wanted.length === 0) {
            throw new ToolError(Code.REQUEST_FAILED, 'add needs at least one entry in `nodes`.');
          }

          // A node type is checked against the project's writing type, because
          // the API stores any string and an invented level renders as a real
          // one. Omitting it stays allowed, as before: the API stores `generic`,
          // which reads as "untyped" rather than as a wrong level, so it is not
          // the silent failure this guards. Only fetched when a type was given.
          const typed = wanted.filter((n) => n.nodeType);
          if (typed.length > 0) {
            const project = await call(`/projects/${projectId}`);
            // The project, not its type: a script's levels are its shape's.
            const levels = await addableLevelsFor(project);
            const allowed = levels.map((l) => l.key);
            const unknown = typed.find((n) => !allowed.includes(n.nodeType));
            if (unknown) {
              throw new ToolError(
                Code.UNKNOWN_NODE_TYPE,
                `"${unknown.nodeType}" is not a level of a ${project.writingType} project. ` +
                  `Use one of: ${allowed.join(', ')}.`,
                { writingType: project.writingType, nodeType: unknown.nodeType, allowed }
              );
            }

            // A frame goes under the lowest prose level, and only there (task
            // #881): the same check manage_storyboard add_frames makes, once
            // per parent, before anything is sent. The other direction — a
            // scene added to a chapter that already holds frames — is not
            // refused: the app still shows those frames (it never orphans a
            // card), and splitting a chapter into scenes is the writer's call.
            const frameParents = new Map();
            for (const n of typed) {
              if (n.nodeType !== FRAME) continue;
              const key = n.parentId ?? null;
              frameParents.set(key, (frameParents.get(key) ?? 0) + 1);
            }
            for (const [parentId, count] of frameParents) {
              await requireFrameHolder(projectId, parentId, levels, { count, verb: 'Add' });
            }
          }

          // The CLIENT mints the ids, which is what the batch endpoint expects:
          // a child can name a parent created earlier in the same request.
          // Nothing here creates nested nodes, so there are no forward
          // references to get wrong — but minting them keeps the ids knowable
          // before the round trip.
          const body = {
            nodes: wanted.map((n) => ({
              id: randomUUID(),
              title: n.title,
              ...(n.nodeType ? { nodeType: n.nodeType } : {}),
              ...(n.parentId ? { parentId: n.parentId } : {}),
              // A frame is planted WITH an empty document, as the app's board
              // plants one: its description lives there, and a frame without
              // one would read as a folder. manage_storyboard add_frames is the
              // fuller path (description, framing and line in one request).
              // A comic panel likewise (epic #57); manage_comic add_panels is
              // its fuller path.
              ...(n.nodeType === FRAME || n.nodeType === PANEL ? { content: descriptionDocument('') } : {}),
              // `order` is deliberately omitted: absent means "append after the
              // last sibling", which is what adding to an outline means. An
              // explicit 0 would put every one of them first, in reverse.
            })),
          };

          const result = await call(`${base}/batch`, { method: 'POST', body });
          return {
            created: (result?.nodes ?? []).map(summarise),
          };
        }

        case 'add_lines':
          requireNode(args);
          return addLines(args);

        case 'rename':
          requireNode(args);
          return {
            updated: summarise(
              await call(`${base}/${args.nodeId}`, { method: 'PATCH', body: { title: args.title } })
            ),
          };

        case 'set_status':
          requireNode(args);
          return {
            updated: summarise(
              await call(`${base}/${args.nodeId}`, {
                method: 'PATCH',
                body: { status: args.status },
              })
            ),
          };

        case 'move': {
          requireNode(args);
          await requireFrameDestination(projectId, args.nodeId, args.parentId ?? null);
          // Its OWN endpoint, never PATCH. Reparenting is the one mutation that
          // can corrupt the tree — PATCH has no parentId field precisely so an
          // unchecked write cannot detach a branch into a cycle — and this path
          // rejects a destination inside the node's own subtree.
          const moved = await call(`${base}/${args.nodeId}/parent`, {
            method: 'PUT',
            body: {
              parentId: args.parentId ?? null,
              ...(args.order === undefined ? {} : { order: args.order }),
            },
          });
          return { moved: summarise(moved) };
        }

        case 'set_plan': {
          requireNode(args);
          // `nodes.metadata` is ASSIGNED, not merged — the repository writes
          // `metadata = $n` with no `||`. So a partial write does not lose one
          // sub-object, it replaces the WHOLE blob: tags, writingType and every
          // view's block go with it. Read the row and rebuild from it.
          const node = await call(`${base}/${args.nodeId}`);
          // A plan is a PARAGRAPH's outline line. On a section it is a key
          // nothing reads — no view, no prompt, no export — and the write
          // succeeds, so it later looks like data somebody meant. `add_lines`
          // already refuses a paragraph passed as the section; this is the same
          // guard from the other direction, and it costs nothing because the
          // row has just been read for the metadata rebuild.
          if (!isBlock(node)) {
            throw new ToolError(
              Code.REQUEST_FAILED,
              'That id is a section, not a paragraph, and a plan belongs to a paragraph. ' +
                'Use set_aim for what a section has to argue or do, add_lines to give it ' +
                'planned paragraphs, or pass the id of one of its paragraphs.'
            );
          }
          const metadata = { ...(node.metadata ?? {}), plan: args.plan };
          if (Array.isArray(args.points)) {
            const points = cleanPoints(args.points);
            if (points.length > 0) metadata.planPoints = points;
            else delete metadata.planPoints;
          }

          return {
            updated: summarise(
              await call(`${base}/${args.nodeId}`, { method: 'PATCH', body: { metadata } })
            ),
          };
        }

        case 'set_aim': {
          requireNode(args);
          if (typeof args.aim !== 'string') {
            throw new ToolError(Code.REQUEST_FAILED, 'set_aim needs `aim` (an empty string clears it).');
          }
          // Same rule as set_plan: metadata is ASSIGNED, so rebuild it from the
          // row. A blank aim deletes the key, matching the app's withAim.
          const node = await call(`${base}/${args.nodeId}`);
          const metadata = { ...(node.metadata ?? {}) };
          const aim = args.aim.trim();
          if (aim) metadata.aim = aim;
          else delete metadata.aim;

          const updated = await call(`${base}/${args.nodeId}`, { method: 'PATCH', body: { metadata } });
          return { updated: { ...summarise(updated), aim: aim || undefined } };
        }

        case 'set_alternate_titles': {
          requireNode(args);
          if (!Array.isArray(args.alternateTitles)) {
            throw new ToolError(
              Code.REQUEST_FAILED,
              'set_alternate_titles needs `alternateTitles` (an empty array clears them).'
            );
          }
          // Rebuilt from the row (metadata ASSIGNS), normalised the way the app's
          // withAlternateTitles does: trimmed, blanks and case-insensitive
          // duplicates dropped, and never the current title.
          const node = await call(`${base}/${args.nodeId}`);
          const seen = new Set([String(node.title ?? '').trim().toLowerCase()]);
          const titles = [];
          for (const raw of args.alternateTitles) {
            const title = typeof raw === 'string' ? raw.trim() : '';
            if (!title || seen.has(title.toLowerCase())) continue;
            seen.add(title.toLowerCase());
            titles.push(title);
          }
          const metadata = { ...(node.metadata ?? {}) };
          if (titles.length > 0) metadata.alternateTitles = titles;
          else delete metadata.alternateTitles;

          const updated = await call(`${base}/${args.nodeId}`, { method: 'PATCH', body: { metadata } });
          return { updated: { ...summarise(updated), alternateTitles: titles } };
        }

        case 'set_numbering':
          requireNode(args);
          return setNumbering(args);

        case 'set_encounter':
          requireNode(args);
          return setEncounter(args);

        case 'delete':
          requireNode(args);
          // Soft, and it takes the whole subtree with it — restorable as one
          // unit by `restore`. Needs the delete consent scope, which the API
          // enforces on the method; a refusal arrives as FORBIDDEN_SCOPE.
          await call(`${base}/${args.nodeId}`, { method: 'DELETE' });
          return {
            deleted: args.nodeId,
            note: 'Soft deleted with everything under it. manage_outline restore brings the whole subtree back.',
          };

        case 'restore':
          requireNode(args);
          await call(`${base}/${args.nodeId}/restore`, { method: 'POST', body: {} });
          return { restored: args.nodeId };

        default:
          throw new ToolError(Code.REQUEST_FAILED, `Unknown action: ${action}`);
      }
    },
  },
];

/**
 * Plan paragraphs: the outline half of a section, with no prose in it.
 *
 * Before this existed, an agent asked for an outline had no way to make one.
 * set_plan needs a paragraph that already exists, `add` makes structural levels
 * and not paragraphs, and write_draft append makes WRITTEN paragraphs. So the
 * outline arrived as prose: every line counted as drafted words, "Tab pulls the
 * line in" and "Draft this" had nothing to work from, and the writer had to
 * delete it all to start.
 *
 * It goes through the same whole-section reconcile as append, composed the same
 * way: every existing block is sent back by id with no content, because a block
 * absent from the list is REMOVED. Each new block carries its `plan`, which the
 * API writes in the INSERT, so a line and its plan land in one transaction or
 * not at all.
 */
/**
 * A frame moved to a new parent must land where add_frames would have put it
 * (task #881): the lowest prose level, by the one shared check in
 * lib/frames.js. Only a frame is checked, and only when its parent changes. A
 * reorder within the same parent is not a placement, and refusing it would
 * strand a frame already sitting on a chapter that later got scenes, which
 * the app still shows.
 */
async function requireFrameDestination(projectId, nodeId, parentId) {
  const node = await call(`/projects/${projectId}/nodes/${nodeId}`);
  if (!isFrame(node) || (node.parentId ?? null) === parentId) return;
  const project = await call(`/projects/${projectId}`);
  const levels = await levelsFor(project);
  // A registry without a frame level cannot say which levels take one, so
  // only the scenes half is checked then rather than refusing every parent.
  const known = levels.some((l) => l.key === FRAME);
  await requireFrameHolder(projectId, parentId, known ? levels : null, { count: 1, verb: 'Move' });
}

async function addLines({ projectId, nodeId, lines }) {
  const plans = (lines ?? [])
    .map((entry) =>
      typeof entry === 'string'
        ? { plan: entry.trim(), points: [] }
        : { plan: String(entry?.line ?? '').trim(), points: cleanPoints(entry?.points) }
    )
    .filter((entry) => entry.plan);
  if (plans.length === 0) {
    throw new ToolError(Code.REQUEST_FAILED, 'add_lines needs at least one non-empty entry in `lines`.');
  }

  const blocks = await sectionBlocks(projectId, nodeId);
  const adoptSectionProse = await refuseUnmigrated(projectId, nodeId, blocks);

  const result = await call(`/projects/${projectId}/nodes/${nodeId}/blocks`, {
    method: 'PUT',
    body: {
      blocks: [
        ...blocks.map((b) => ({ id: b.id })),
        // Points ride in the same INSERT as the plan (BlockSave.planPoints),
        // so a line never exists without what it has to cover.
        ...plans.map(({ plan, points }) => ({
          id: randomUUID(),
          plan,
          ...(points.length > 0 ? { planPoints: points } : {}),
        })),
      ],
      ...(adoptSectionProse ? { adoptSectionProse: true } : {}),
    },
  });

  const existing = new Set(blocks.map((b) => b.id));
  return {
    planned: (result?.blocks ?? [])
      .filter((b) => !existing.has(b.id))
      .map((b) => ({
        id: b.id,
        plan: b.metadata?.plan,
        ...(Array.isArray(b.metadata?.planPoints) ? { points: b.metadata.planPoints } : {}),
      })),
    paragraphs: (result?.blocks ?? []).length,
    note:
      'Planned, not written. Each line shows in the outline and as an empty paragraph in ' +
      'the draft. Fill one with write_draft fill_plan, or leave them for the writer.',
  };
}

/**
 * A writer's override of a node's number: pin, split from the previous, exclude,
 * or clear. Stored in `metadata.numbering`; the NUMBER itself is derived by the
 * API and never written by anyone.
 *
 * Exactly one per call, as the app's withNumberingOverride keeps exactly one:
 * a pinned node that is also a split is a combination nobody decided the
 * meaning of, and the API refuses it. `metadata` ASSIGNS, so the row is read
 * and the whole blob rebuilt — a shot's metadata also holds its compiler
 * overrides and start-frame plan.
 */
async function setNumbering({ projectId, nodeId, pin, splitFromPrevious, exclude, clear }) {
  const chosen = [
    typeof pin === 'string' && pin.trim() !== '',
    splitFromPrevious === true,
    exclude === true,
    clear === true,
  ].filter(Boolean).length;
  if (chosen !== 1) {
    throw new ToolError(
      Code.REQUEST_FAILED,
      'set_numbering needs exactly one of: pin, splitFromPrevious, exclude, clear.'
    );
  }

  const base = `/projects/${projectId}/nodes/${nodeId}`;
  const node = await call(base);
  const metadata = { ...(node.metadata ?? {}) };
  if (clear) delete metadata.numbering;
  else if (splitFromPrevious) metadata.numbering = { splitOf: 'previous' };
  else if (exclude) metadata.numbering = { exclude: true };
  else metadata.numbering = { pin: pin.trim() };

  const updated = await call(base, { method: 'PATCH', body: { metadata } });
  return {
    updated: summarise(updated),
    // One override renumbers the siblings after it, whose rows this call does
    // not return. Say so rather than let a stale outline be trusted.
    note: 'Numbers after this node may have changed too. Call get_outline to see them.',
  };
}

/**
 * Set an encounter's combatants, terrain, treasure or notes
 * (`metadata.encounter`, the app's EncounterData). Only on an encounter node:
 * the key on a scene is one nothing reads. Every combatant is resolved before
 * anything is written, and the metadata is rebuilt from the row as read,
 * because `nodes.metadata` ASSIGNS.
 */
async function setEncounter({ projectId, nodeId, combatants, terrain, treasure, notes }) {
  if ([combatants, terrain, treasure, notes].every((v) => v === undefined)) {
    throw new ToolError(
      Code.REQUEST_FAILED,
      'set_encounter needs at least one of combatants, terrain, treasure or notes.'
    );
  }
  const base = `/projects/${projectId}/nodes/${nodeId}`;
  const node = await call(base);
  if (!isEncounter(node)) {
    throw new ToolError(
      Code.REQUEST_FAILED,
      `That node is a ${node.nodeType}, not an encounter. Add one under the scene or session ` +
        'with manage_outline add (nodeType "encounter"), then set it.',
      { nodeType: node.nodeType }
    );
  }
  const resolved = combatants === undefined ? undefined : await resolveCombatants(projectId, combatants);
  const encounter = nextEncounter(encounterOf(node), { combatants: resolved, terrain, treasure, notes });
  const updated = await call(base, { method: 'PATCH', body: { metadata: withEncounter(node.metadata, encounter) } });
  return { updated: summarise(updated), encounter: describeEncounter(encounter, await rateEncounter(projectId, encounter)) };
}

/** Trimmed, blanks dropped: the app's withPoints rule. */
function cleanPoints(points) {
  return (Array.isArray(points) ? points : [])
    .map((p) => (typeof p === 'string' ? p.trim() : ''))
    .filter(Boolean);
}

function requireNode(args) {
  if (!args.nodeId) {
    throw new ToolError(Code.REQUEST_FAILED, `${args.action} needs a nodeId.`);
  }
}

/** What a caller needs back, not the whole row. */
const summarise = (n) => ({
  id: n.id,
  title: n.title,
  ordinal: ordinalOf(n),
  nodeType: n.nodeType,
  status: n.status,
  parentId: n.parentId ?? undefined,
});
