import type { Vocabulary } from '@/lib/types/core/writing-types';

/**
 * A screenplay's elements, as they live in a block's document (epic #65,
 * Design c6b03c93, proposal 35903b48).
 *
 * The rule the whole editor rests on is unchanged: ONE top-level node is ONE
 * block row. So the six elements a screenwriter knows map onto blocks in three
 * different ways, and only one of them is new:
 *
 *  - **Scene heading** is not a block at all. It is the SCENE's title — a
 *    script scene is already a node, and a heading is what a screenplay calls
 *    one. Nothing here models it.
 *  - **Action** and **transition** are ordinary paragraphs carrying an
 *    `element` attribute. A paragraph with NO element reads as action, which is
 *    why every script written before this needs no migration.
 *  - **Character, parenthetical and dialogue** are ONE block: a `speech` node
 *    holding a cue, then dialogue and parentheticals in any order. A speech is
 *    the unit a writer plans, comments on and rewrites ("Ana refuses"), so it
 *    gets one outline line, and it has exactly one speaker for the `speaks`
 *    link (#851) to name. An element per block was rejected because the
 *    outline would read "ANA", "(beat)", "No." as three beats.
 *
 * Everything is stored AS TYPED. The cue's capitals and a transition's are
 * drawn by CSS; an extension such as "(V.O.)" is part of the cue's text, and a
 * parenthetical keeps its brackets. The text is exactly what is printed, so
 * plain text, search, the Markdown export and the AI all read it with no
 * knowledge of screenplays at all. (CONT'D) and (MORE) are never stored: like
 * scene numbers, they are derived where they are drawn.
 */

/** A paragraph's `element` attribute. Absent means action. */
export const PARAGRAPH_ELEMENTS = ['action', 'transition'] as const;
export type ParagraphElement = (typeof PARAGRAPH_ELEMENTS)[number];

/** The node types inside a speech, in the order a speech is written. */
export const SPEECH = 'speech';
export const CUE = 'cue';
export const PARENTHETICAL = 'parenthetical';
export const DIALOGUE = 'dialogue';

/** Every textblock a speech can hold. Each is a line of its own. */
export const SPEECH_LINE_TYPES = [CUE, PARENTHETICAL, DIALOGUE] as const;

/** The six elements as a writer names them (Final Draft's order, ⌘1–⌘6). */
export const SCREENPLAY_ELEMENTS = [
  'sceneHeading',
  'action',
  'character',
  'parenthetical',
  'dialogue',
  'transition',
] as const;
export type ScreenplayElement = (typeof SCREENPLAY_ELEMENTS)[number];

/**
 * Whether a section is written as a screenplay.
 *
 * Asked of the VOCABULARY rather than the writing type, because that is the
 * question that already tells a script's scene from a produced script's SHOT
 * (`vocabularyFor` answers 'shortform-video' for a shot). A shot holds a
 * generator's description, never screenplay text, so it keeps ordinary
 * paragraphs — switching production on or off never changes the script.
 */
export function isScreenplay(vocabulary: Vocabulary | undefined): boolean {
  return vocabulary === 'script';
}

/** A paragraph's element, read from its attributes. Anything unknown is action. */
export function paragraphElement(attrs: Record<string, unknown> | null | undefined): ParagraphElement {
  return attrs?.element === 'transition' ? 'transition' : 'action';
}

/** A cast member as a script's keys and suggestions need one. */
export interface CastMember {
  id: string;
  name: string;
}

/**
 * The NAME in a character cue, without the extensions a screenwriter types
 * after it: "Ana (V.O.)" and "ANA (CONT'D)" are both Ana. Uppercased, so two
 * cues compare the way the page prints them.
 */
export function cueName(text: string): string {
  return text.replace(/\s*\([^)]*\)?\s*$/g, '').replace(/\s*\([^)]*\)\s*/g, ' ').trim().toUpperCase();
}

/**
 * The cast member a cue names, or null: exactly one character whose name is
 * the cue's name. Two characters sharing a name resolve to neither, because
 * a guess here would put one person's lines in another's count.
 */
export function resolveCue(text: string, cast: readonly CastMember[]): string | null {
  const name = cueName(text);
  if (name === '') return null;
  const matches = cast.filter((member) => member.name.trim().toUpperCase() === name);
  return matches.length === 1 ? matches[0].id : null;
}

/** The extensions offered after a name: voice over, off screen, off camera. */
export const CUE_EXTENSIONS = ['(V.O.)', '(O.S.)', '(O.C.)'] as const;

/**
 * What to offer while a cue is being typed (Design c6b03c93 section 4): the
 * cast first, then names already used in this scene, matching what has been
 * typed; after a name and an open bracket, the extensions. Each suggestion is
 * the WHOLE cue it would leave. Nothing once the cue already says exactly
 * one of them.
 */
export function cueSuggestions(
  typed: string,
  cast: readonly CastMember[],
  usedNames: readonly string[],
  limit = 5
): Array<{ text: string; from: 'cast' | 'used' | 'extension' }> {
  const open = typed.lastIndexOf('(');
  if (open >= 0 && !typed.slice(open).includes(')')) {
    const name = typed.slice(0, open).trimEnd();
    if (name === '') return [];
    const partial = typed.slice(open).toUpperCase();
    return CUE_EXTENSIONS.filter((ext) => ext.startsWith(partial) && ext !== partial).map((ext) => ({
      text: `${name} ${ext}`,
      from: 'extension' as const,
    }));
  }
  const prefix = typed.trim().toUpperCase();
  if (prefix === '') return [];
  const out: Array<{ text: string; from: 'cast' | 'used' }> = [];
  const seen = new Set<string>();
  const offer = (name: string, from: 'cast' | 'used') => {
    const key = name.trim().toUpperCase();
    if (key === '' || seen.has(key) || !key.startsWith(prefix) || key === prefix) return;
    seen.add(key);
    out.push({ text: name.trim(), from });
  };
  for (const member of cast) offer(member.name, 'cast');
  for (const name of usedNames) offer(name, 'used');
  // An exact match means the name is finished: nothing left to offer.
  if (cast.some((m) => m.name.trim().toUpperCase() === prefix) || usedNames.some((n) => n.trim().toUpperCase() === prefix)) {
    return [];
  }
  return out.slice(0, limit);
}

/**
 * Who speaks in a scene, from its blocks' documents (This scene's "Speaks",
 * #851): one entry per speaker, in order of first line, counting speeches.
 * A cue resolved to a cast member groups by that member; any other name by
 * the name as printed.
 */
export function speakersOf(
  blocks: ReadonlyArray<{ content?: { document?: unknown } | null }>
): Array<{ entityId: string | null; name: string; speeches: number }> {
  const out = new Map<string, { entityId: string | null; name: string; speeches: number }>();
  for (const block of blocks) {
    const top = (block.content?.document as { content?: Array<Record<string, unknown>> } | undefined)?.content?.[0];
    if (!top || top.type !== SPEECH) continue;
    const cue = (top.content as Array<{ type?: string; attrs?: Record<string, unknown>; content?: Array<{ text?: string }> }> | undefined)?.[0];
    if (!cue || cue.type !== CUE) continue;
    const text = (cue.content ?? []).map((c) => c.text ?? '').join('');
    const name = cueName(text);
    if (name === '') continue;
    const entityId = typeof cue.attrs?.entityId === 'string' ? cue.attrs.entityId : null;
    const key = entityId ?? `name:${name}`;
    const entry = out.get(key);
    if (entry) entry.speeches += 1;
    else out.set(key, { entityId, name, speeches: 1 });
  }
  return [...out.values()];
}

/*
 * SCENE HEADINGS (#851, part 2; Design c6b03c93 section 4).
 *
 * A heading is the scene's TITLE, typed freely and kept as typed. These read
 * it as its three parts — INT./EXT., a place, a time — only to suggest the
 * next part and to notice when the place is one the story world knows.
 */

/** The prefixes, in the order offered. */
export const HEADING_PREFIXES = ['INT.', 'EXT.', 'INT./EXT.'] as const;
/** The times, in the order offered. */
export const HEADING_TIMES = ['DAY', 'NIGHT', 'CONTINUOUS', 'LATER', 'MORNING', 'EVENING'] as const;

const PREFIX = /^(int\.?\s*\/\s*ext\.?|i\/e\.?|int\.?|ext\.?|est\.?)(\s+|$)/i;
const TIME_SEPARATOR = /\s+[-–—]\s*/;

export interface HeadingParts {
  /** As typed ("Int."), or '' when the heading has none. */
  prefix: string;
  place: string;
  /** Null when no " - " has been typed yet. */
  time: string | null;
}

/** A heading read as its parts. Anything without a prefix is all place. */
export function parseHeading(title: string): HeadingParts {
  const match = title.match(PREFIX);
  const prefix = match ? match[1] : '';
  const rest = match ? title.slice(match[0].length) : title;
  const parts = rest.split(TIME_SEPARATOR);
  if (parts.length < 2) return { prefix, place: rest.trim(), time: null };
  const time = parts.pop() ?? '';
  return { prefix, place: parts.join(' - ').trim(), time: time.trim() };
}

/** The place a heading names, uppercased for comparing, or ''. */
export function placeOfHeading(title: string): string {
  const { prefix, place } = parseHeading(title);
  return prefix ? place.toUpperCase() : '';
}

/**
 * What to offer while a heading is being typed: each suggestion is the WHOLE
 * heading it would leave. Places come from the story world first, then from
 * this script's other headings; a place already finished offers the times.
 */
export function headingSuggestions(
  draft: string,
  knownPlaces: readonly string[],
  usedPlaces: readonly string[],
  limit = 6
): string[] {
  const typed = draft.replace(/^\s+/, '');
  const { prefix, place, time } = parseHeading(typed);
  const starts = (option: string, partial: string) =>
    option.toUpperCase().startsWith(partial.toUpperCase()) && option.toUpperCase() !== partial.toUpperCase();

  if (!prefix) {
    // "", "i", "ex": the prefixes; anything longer is somebody's free heading.
    if (typed.length > 4) return [];
    return HEADING_PREFIXES.filter((p) => typed === '' || starts(p, typed)).map((p) => `${p} `);
  }
  const head = typed.slice(0, typed.toUpperCase().indexOf(prefix.toUpperCase()) + prefix.length);

  if (time === null) {
    const all = [...knownPlaces, ...usedPlaces];
    const exact = all.find((p) => p.trim().toUpperCase() === place.toUpperCase());
    if (exact && place !== '') {
      return HEADING_TIMES.slice(0, limit).map((t) => `${head} ${exact.trim()} - ${t}`);
    }
    if (place === '') return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const option of all) {
      const key = option.trim().toUpperCase();
      if (key === '' || seen.has(key) || !starts(option.trim(), place)) continue;
      seen.add(key);
      out.push(`${head} ${option.trim()}`);
    }
    return out.slice(0, limit);
  }
  const before = typed.slice(0, typed.length - time.length).replace(/\s*$/, ' ');
  return HEADING_TIMES.filter((t) => starts(t, time)).map((t) => `${before}${t}`).slice(0, limit);
}

/**
 * The story-world place a heading names, when exactly one is called that.
 * What "Set place" offers (Design section 4).
 */
export function placeNamedBy(title: string, places: readonly CastMember[]): CastMember | null {
  const place = placeOfHeading(title);
  if (place === '') return null;
  const matches = places.filter((p) => p.name.trim().toUpperCase() === place);
  return matches.length === 1 ? matches[0] : null;
}

/*
 * DUAL DIALOGUE (#858; Design D-46, Decision DEC-239).
 *
 * Two characters speaking at once are still TWO speeches, two blocks and two
 * outline lines, each with its own speaker. The SECOND carries `dual: true`
 * ("spoken at the same time as the speech before it"), as Fountain marks the
 * second name with ^. Nothing is stored on the first, so a pair cannot be
 * half-recorded: the mark is one attribute on one node.
 *
 * Whether a marked speech is PAIRED is derived wherever it is drawn, never
 * stored, by the rule the Final Draft writer (api/internal/core/export/fdx.go
 * `render`) and both paginators (paginate.go, paginate.ts) use: reading in
 * order, a speech followed by a speech marked dual is a pair, and both are
 * used up. So a dual speech after action, or after a speech that is already
 * the second of a pair, is drawn as an ordinary speech, and pairs again the
 * moment a speech comes back before it. The words are never at risk.
 *
 * The editor reads the rule over its top-level nodes; the exports read it over
 * what they PRINT, so an empty paragraph between two speeches separates them
 * on screen but not on the page. That is the one place the two can differ, and
 * it is the writer's own empty line, visible where it matters.
 */

/** Where a top-level node stands in a dual dialogue pair, if it is in one. */
export type DualRole = 'first' | 'second' | null;

/** A top-level node as the pairing rule reads it: its type and attributes. */
export interface DualCandidate {
  type?: string;
  attrs?: Record<string, unknown> | null;
}

/** Whether a speech is marked as spoken with the one before it. */
export function isDualSpeech(node: DualCandidate | null | undefined): boolean {
  return !!node && node.type === SPEECH && node.attrs?.dual === true;
}

/**
 * Each node's place in a pair, by the rule above. A null (or undefined) node
 * is one not known here, such as a block whose prose was withheld: it pairs
 * with nothing.
 */
export function dualRoles(nodes: ReadonlyArray<DualCandidate | null | undefined>): DualRole[] {
  const roles: DualRole[] = nodes.map(() => null);
  for (let i = 0; i + 1 < nodes.length; i++) {
    if (nodes[i]?.type === SPEECH && isDualSpeech(nodes[i + 1])) {
      roles[i] = 'first';
      roles[i + 1] = 'second';
      i++;
    }
  }
  return roles;
}

/**
 * The top-level node of a block's stored document (a `doc` holding one node,
 * or the node itself), or null when the document is not in hand.
 */
export function blockTop(document: unknown): DualCandidate | null {
  if (!document || typeof document !== 'object') return null;
  const doc = document as DualCandidate & { content?: DualCandidate[] };
  return doc.type === 'doc' ? (doc.content?.[0] ?? null) : doc;
}

/**
 * Fountain's dual mark typed after a name: "BRICK ^". Matched at the END of a
 * cue only, with or without the space, so a caret elsewhere in a name stays
 * the writer's own.
 */
export const DUAL_CUE_MARK = /\s*\^\s*$/;
