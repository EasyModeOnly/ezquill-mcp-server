/**
 * The four project types a person picks from (epic #55, task #698): Story,
 * Document, Script and Poetry, each with its second question — a story's
 * length, a document's form, a script's shape — or none.
 *
 * This is presentation over the registry, not a second registry. The levels an
 * option creates are read from `getNodeTypes`, so a card cannot describe a
 * binder the wizard does not build; what lives here is only what a person
 * reads: the names of the types and of their shapes.
 */

import {
  DEFAULT_SCRIPT_SHAPE,
  FOLDED_WRITING_TYPES,
  SHAPES_BY_TYPE,
  isShapedWritingType,
  type ProjectShape,
  type ProjectStructure,
  type StructureRef,
  type WritingType,
} from './writing-types';
import { getNodeTypes, getNodeTypeLabel } from './node-types';

/** What a new project may be. Every other writing type is retired or folded. */
export type ProjectType = 'story' | 'document' | 'script' | 'poetry' | 'comic' | 'campaign';

export const PROJECT_TYPES: readonly ProjectType[] = ['story', 'document', 'script', 'poetry', 'comic', 'campaign'];

/**
 * The types the wizard and the type switcher OFFER. Comic was held back from
 * this list while it existed only in the data (epic #57, task #707), and
 * Campaign the same way (epic #75) until its Design (D:48) was approved and
 * the wizard could ask its questions (T:947). Every type is offered now; the
 * list stays so the next type can be held back the same way.
 *
 * The manuscript import still leaves Comic and Campaign out: it maps a prose
 * file's headings onto levels, and no heading describes a panel, an encounter
 * or a session.
 */
export const OFFERED_PROJECT_TYPES: readonly ProjectType[] = PROJECT_TYPES;

export const isProjectType = (value: unknown): value is ProjectType =>
  typeof value === 'string' && (PROJECT_TYPES as readonly string[]).includes(value);

export const PROJECT_TYPE_LABELS: Record<ProjectType, string> = {
  story: 'Story',
  document: 'Document',
  script: 'Script',
  poetry: 'Poetry',
  comic: 'Comic',
  campaign: 'Campaign',
};

/** What each shape is called where a person picks it. One table, every shaped type. */
export const SHAPE_LABELS: Record<ProjectShape, string> = {
  novel: 'Novel',
  novella: 'Novella',
  'short-story': 'Short story',
  paper: 'Paper',
  article: 'Article',
  post: 'Post',
  report: 'Report',
  documentation: 'Documentation',
  feature: 'Feature',
  series: 'Series',
  parts: 'Parts',
  manga: 'Manga',
  webtoon: 'Webtoon',
  'graphic-novel': 'Graphic novel',
  'comic-book': 'Comic book',
  'one-shot': 'One-shot',
  adventure: 'Adventure',
  sandbox: 'Sandbox',
};

/**
 * The shape a type starts on, or null when it has none to start on.
 *
 * A Document has NO default (owner's decision, 2026-11-12): the form sets the
 * levels and cannot change once the binder has anything in it, and defaulting
 * to the registry's fallback (Paper) would quietly give a blogger Parts and
 * Chapters. A Comic has none for the same reason (a webtoon has no pages), and
 * a Campaign none either (a sandbox has no chapters). Poetry has no shape at all.
 */
export const defaultShapeFor = (type: ProjectType): ProjectShape | null => {
  if (type === 'story') return 'novel';
  if (type === 'script') return DEFAULT_SCRIPT_SHAPE;
  return null;
};

/**
 * Whether a type must have its shape picked before anything is created: a
 * shaped type with no default (a Document, a Comic). The browser half of the
 * API's `writingtypes.RequiresShape`, derived from `defaultShapeFor` so the two
 * rules here cannot disagree.
 */
export const requiresShape = (type: ProjectType): boolean =>
  defaultShapeFor(type) === null && shapesFor(type).length > 0;

/** The shapes a type offers, in the order they are offered. Empty for poetry. */
export const shapesFor = (type: WritingType): readonly ProjectShape[] =>
  isShapedWritingType(type) ? SHAPES_BY_TYPE[type] : [];

/**
 * Which of the four a stored writing type is. A folded type (a row the
 * migration to Story and Document has not reached) reads as what it became;
 * a retired one (screenplay, shortform video) as a script.
 */
export const projectTypeOf = (writingType: WritingType | string): ProjectType => {
  if (isProjectType(writingType)) return writingType;
  const folded = FOLDED_WRITING_TYPES[writingType as WritingType];
  if (folded) return folded.writingType;
  if (writingType === 'screenplay' || writingType === 'shortform-video') return 'script';
  return 'story';
};

/**
 * How a project is named wherever its type is shown: "Story · Novel",
 * "Document · Article", "Script · Series", "Poetry".
 *
 * A shaped type with no readable shape shows the type alone rather than
 * guessing one — a Document without a form is a fact worth not hiding.
 */
export const projectTypeLabel = (project: { writingType: WritingType | string; shape?: string | null }): string => {
  const folded = FOLDED_WRITING_TYPES[project.writingType as WritingType];
  const type = projectTypeOf(project.writingType);
  const shape = (folded?.shape ?? project.shape) as ProjectShape | null | undefined;
  const label = PROJECT_TYPE_LABELS[type];
  if (!shape || !shapesFor(type).includes(shape)) return label;
  return `${label} · ${SHAPE_LABELS[shape]}`;
};

/**
 * The FORM alone, the second half of `projectTypeLabel`: "Novel", "Paper",
 * "Webtoon". A type with no readable shape (Poetry, or a Document whose form
 * is unknown) gives the type, so there is always a word to show.
 *
 * What the project bar prints under the title (design #762 §3): the type is
 * already implied by the tabs and the vocabulary, and the form is the part a
 * writer would actually say.
 */
export const projectFormLabel = (project: { writingType: WritingType | string; shape?: string | null }): string => {
  const full = projectTypeLabel(project);
  const cut = full.indexOf(' · ');
  return cut === -1 ? full : full.slice(cut + 3);
};

/** A structure's levels as a person reads them: "Part › Chapter › Scene". */
export const levelChain = (ref: StructureRef): string =>
  getNodeTypes(ref)
    .map((level) => level.label)
    .join(' › ');

/** A structure's levels as a lowercase list of plurals: "parts · chapters · scenes". */
export const levelPlurals = (ref: StructureRef): string =>
  getNodeTypes(ref)
    .map((level) => level.pluralLabel.toLowerCase())
    .join(' · ');

/** The structure a type and shape make, for asking the registry about it. */
export const structureFor = (
  type: ProjectType,
  shape: ProjectShape | null | undefined,
  production = false
): ProjectStructure => ({
  writingType: type,
  shape: shape ?? null,
  production: type === 'script' && production,
});

/**
 * "3 Parts, 24 Chapters": counts of node types, named in a structure's own
 * words and in the order given.
 */
export const describeNodeCounts = (
  counts: readonly { nodeType: string; count: number }[],
  ref?: ProjectStructure
): string =>
  counts
    .map(({ nodeType, count }) => {
      const own = ref ? getNodeTypes(ref).find((d) => d.key === nodeType) : undefined;
      const one = own?.label ?? getNodeTypeLabel(nodeType, ref);
      const many = own?.pluralLabel ?? `${one}s`;
      return `${count} ${count === 1 ? one : many}`;
    })
    .join(', ');
