/**
 * Node types: the structural vocabulary of the binder tree.
 *
 * `nodes.node_type` is an open TEXT column, deliberately — the vocabulary grows
 * whenever a writing type gains a structural level, and constraining it in
 * Postgres would mean a migration each time. This registry is what the column
 * is validated against instead, and it lives here so the UI, the creation
 * wizard and the terminology layer all read the same definition.
 *
 * It also records NESTING, which is the thing the old two-level
 * section → work model could not express: a novel is part → chapter → scene,
 * an academic paper part → chapter → section → subsection.
 *
 * **The Go API serves a generated copy** (`GET /api/v1/writing-types`, from
 * `api/internal/core/writingtypes/writing-types.json`) for clients that cannot
 * import this file — the MCP connector. After changing NODE_TYPES, run `make
 * writing-types-sync`; `writing-types-artifact.test.ts` fails until you do.
 */

import {
  CAMPAIGN_SHAPES,
  COMIC_FORMS,
  DEFAULT_SCRIPT_SHAPE,
  DOCUMENT_FORMS,
  FORM_VOCABULARY,
  SCRIPT_SHAPES,
  STORY_SHAPES,
  isCampaignShape,
  isComicForm,
  isDocumentForm,
  isScriptShape,
  toStructure,
  type CampaignShape,
  type ComicForm,
  type ProjectStructure,
  type ScriptShape,
  type ShapedWritingType,
  type StructureRef,
  type Vocabulary,
  type WritingType,
} from './writing-types';

/**
 * Every structural type across every writing type.
 *
 * The union exists for autocomplete and exhaustiveness, not enforcement — the
 * API accepts any string, so a value absent from this list is unrecognised
 * rather than invalid.
 */
export type NodeType =
  // Containers
  | 'part'
  | 'act'
  | 'sequence'
  | 'collection'
  | 'guide'
  | 'report'
  | 'season'
  | 'episode'
  | 'volume'
  | 'issue'
  // Chapter-level
  | 'chapter'
  | 'section'
  | 'article'
  | 'post'
  // Leaf-level
  | 'scene'
  | 'subsection'
  | 'page'
  | 'poem'
  | 'entry'
  | 'shot'
  // A campaign's levels (epic #75): a sandbox's session, and what sits under
  // a scene or a session.
  | 'session'
  | 'encounter'
  | 'read-aloud'
  | 'handout'
  // Under a story's scene while its storyboard is on (epic #56).
  | 'frame'
  // A comic's picture level, built on the frame (epic #57).
  | 'panel'
  // Front and back matter
  | 'prologue'
  | 'epilogue'
  | 'abstract'
  | 'appendix'
  | 'bibliography'
  | 'generic'
  // In every writing type rather than any one chain: see GROUP_NODE_TYPE.
  | 'group'
  // Not a structural level: see BLOCK_NODE_TYPE below.
  | 'block';

/**
 * A BLOCK: one paragraph-sized unit of prose, and the smallest thing in the
 * binder.
 *
 * It is a node like any other — its own row, its own `document`, its own
 * `order`, its own `content_version`, its own `node_entities` links — which is
 * what lets the outline line and the paragraph it plans be the same thing seen
 * twice rather than two records somebody has to keep in step.
 *
 * **It is deliberately absent from every writing type's chain in NODE_TYPES**,
 * and that absence is doing work:
 *
 *  - `getNodeTypeOptions` never offers it, so no creation dialog invites a
 *    writer to "Add Block". A block arrives by writing one, which is the only
 *    way a paragraph has ever arrived.
 *  - `getContainerNodeTypes` never names it, so the wizard cannot plant one and
 *    `structurePlan` stops where it already stopped: at the first level that
 *    carries prose.
 *  - It belongs to no writing type because it belongs to all of them. Every
 *    other entry in the registry is a word one kind of writing uses — a Scene, a
 *    Shot, a Stanza — and a paragraph is not.
 *
 * `getNodeTypeLabel('block')` answers "Paragraph", which is what a stray one
 * should read as if it ever surfaces in a structural list: "block" is our word,
 * not the writer's (plain-word guide).
 */
export const BLOCK_NODE_TYPE = 'block';

/**
 * Whether a node type is the paragraph unit rather than a structural level.
 *
 * Ask this instead of comparing to the string. Every view that ENUMERATES nodes
 * has to answer it — a kanban column of paragraphs, a timeline of paragraphs
 * and a binder row per paragraph are each meaningless — and a literal spread
 * across those files is a literal one of them will spell differently.
 */
export const isBlockNodeType = (nodeType: string | undefined | null): boolean =>
  nodeType === BLOCK_NODE_TYPE;

/**
 * Whether a node of this type in this writing type is PRODUCED, and so carries
 * a production status (epic #38). The API refuses a status anywhere else.
 */
export const isProducedNodeType = (structure: StructureRef | undefined, nodeType: string): boolean =>
  Boolean(structure && getNodeTypes(structure).some((d) => d.key === nodeType && d.produced));

export interface NodeTypeDefinition {
  key: NodeType;
  label: string;
  pluralLabel: string;
  /**
   * Types that may be created directly inside a node of this type. Empty means
   * a leaf by convention — the schema still permits children, because a writer
   * who wants to split a scene should not be blocked by a UI vocabulary.
   */
  children: readonly NodeType[];
  /**
   * Whether creating this type starts it with a document.
   *
   * False makes it a container: `content` is omitted on create, so the row's
   * document is NULL. This is only a default — writing into a container
   * promotes it to a prose node, and a chapter may hold prose AND children.
   */
  carriesProse: boolean;
  /**
   * Whether a node at this level shows a structural number beside its title
   * ("Ep. 3 · Follow the Recipe").
   *
   * The number is DERIVED from position by the Go API and never stored — a
   * stored position goes stale on the first reorder, which is exactly the
   * defect of a number typed into a title. This is the DEFAULT; a project may
   * switch numbering on or off per level (`projects.metadata.numbering`).
   */
  numbered: boolean;
  /** The short form printed before the number: "Ep.", "Shot", "Ch.". */
  numberLabel: string;
  /**
   * What the count restarts on, by default.
   *
   * - `parent`: position among numbered siblings, so episodes restart at 1
   *   every season, as in most broadcast numbering.
   * - `project`: position across the whole project in tree order, so episode
   *   14 can be the second of season 2, and chapter 12 stays 12 when it sits
   *   in Part II.
   */
  numberScope: NumberScope;
  /**
   * Whether a node at this level is PRODUCED — generated, reviewed and locked,
   * not only written — and so carries a production status (epic #38). The API
   * refuses a status anywhere else. An episode is not produced; its status is
   * rolled up from its shots (`rollupProductionStatus`), never stored.
   */
  produced?: boolean;
}

export type NumberScope = 'parent' | 'project';

/**
 * A GROUP: a folder that takes no part in numbering — "Unproduced scripts",
 * "Specials", "Deleted scenes", "Batch 1 shorts".
 *
 * Like BLOCK_NODE_TYPE it is **deliberately absent from every writing type's
 * chain**, because it belongs to all of them and planting must never produce
 * one: `getNodeTypes`, `getContainerNodeTypes` and `structurePlan` never see
 * it. It is reachable through `getNodeTypeDefinition` and offered LAST by
 * `getNodeTypeOptions`, under any parent.
 *
 * It is a level rather than an "exclude from numbering" flag on some other
 * type because a group of episodes is not itself an episode: a flagged
 * `episode` row holding six episodes would claim to be one in every other
 * place that reads `node_type`. What the flag is still right for — one special
 * episode among numbered ones — is a per-node override, not this.
 *
 * Numbering treats a group as transparent to its siblings (the episodes beside
 * "Specials" count as though it were not there) and its children as a
 * sequence of their own.
 */
export const GROUP_NODE_TYPE = 'group';

export const GROUP_DEFINITION: NodeTypeDefinition = {
  key: 'group',
  label: 'Group',
  pluralLabel: 'Groups',
  children: [],
  carriesProse: false,
  numbered: false,
  numberLabel: 'Group',
  numberScope: 'parent',
};

/** Whether a node type is the unnumbered grouping folder. */
export const isGroupNodeType = (nodeType: string | undefined | null): boolean =>
  nodeType === GROUP_NODE_TYPE;

/**
 * The structural levels of each writing type, OUTERMOST FIRST.
 *
 * The first entry is what belongs at the project root; `children` chains the
 * rest. Blog and journalism are genuinely flat, which is why they were the only
 * two the old model served correctly.
 *
 * Numbering defaults follow the convention of the form: a novel's chapters run
 * on across its parts (`project`), a show's episodes restart each season
 * (`parent`), a screenplay numbers every scene straight through. Levels a
 * writer names rather than counts — a poem, a post, a report — are unnumbered.
 */
export const NODE_TYPES: Record<Exclude<Vocabulary, 'script' | 'comic' | 'campaign'>, readonly NodeTypeDefinition[]> = {
  novel: [
    { key: 'part', label: 'Part', pluralLabel: 'Parts', children: ['chapter'], carriesProse: false,
      numbered: true, numberLabel: 'Part', numberScope: 'parent' },
    { key: 'chapter', label: 'Chapter', pluralLabel: 'Chapters', children: ['scene'], carriesProse: true,
      numbered: true, numberLabel: 'Ch.', numberScope: 'project' },
    { key: 'scene', label: 'Scene', pluralLabel: 'Scenes', children: [], carriesProse: true,
      numbered: false, numberLabel: 'Scene', numberScope: 'parent' },
  ],
  academic: [
    { key: 'part', label: 'Part', pluralLabel: 'Parts', children: ['chapter'], carriesProse: false,
      numbered: true, numberLabel: 'Part', numberScope: 'parent' },
    { key: 'chapter', label: 'Chapter', pluralLabel: 'Chapters', children: ['section'], carriesProse: true,
      numbered: true, numberLabel: 'Ch.', numberScope: 'project' },
    { key: 'section', label: 'Section', pluralLabel: 'Sections', children: ['subsection'], carriesProse: true,
      numbered: true, numberLabel: '§', numberScope: 'parent' },
    { key: 'subsection', label: 'Subsection', pluralLabel: 'Subsections', children: [], carriesProse: true,
      numbered: true, numberLabel: '§', numberScope: 'parent' },
  ],
  screenplay: [
    { key: 'act', label: 'Act', pluralLabel: 'Acts', children: ['sequence'], carriesProse: false,
      numbered: true, numberLabel: 'Act', numberScope: 'parent' },
    { key: 'sequence', label: 'Sequence', pluralLabel: 'Sequences', children: ['scene'], carriesProse: false,
      numbered: false, numberLabel: 'Seq.', numberScope: 'parent' },
    { key: 'scene', label: 'Scene', pluralLabel: 'Scenes', children: [], carriesProse: true,
      numbered: true, numberLabel: 'Sc.', numberScope: 'project' },
  ],
  technical: [
    { key: 'guide', label: 'Guide', pluralLabel: 'Guides', children: ['section'], carriesProse: false,
      numbered: false, numberLabel: 'Guide', numberScope: 'parent' },
    { key: 'section', label: 'Section', pluralLabel: 'Sections', children: ['page'], carriesProse: true,
      numbered: true, numberLabel: '§', numberScope: 'project' },
    { key: 'page', label: 'Page', pluralLabel: 'Pages', children: [], carriesProse: true,
      numbered: false, numberLabel: 'Page', numberScope: 'parent' },
  ],
  business: [
    { key: 'report', label: 'Report', pluralLabel: 'Reports', children: ['section'], carriesProse: false,
      numbered: false, numberLabel: 'Report', numberScope: 'parent' },
    { key: 'section', label: 'Section', pluralLabel: 'Sections', children: ['subsection'], carriesProse: true,
      numbered: true, numberLabel: '§', numberScope: 'parent' },
    { key: 'subsection', label: 'Subsection', pluralLabel: 'Subsections', children: [], carriesProse: true,
      numbered: true, numberLabel: '§', numberScope: 'parent' },
  ],
  poetry: [
    { key: 'collection', label: 'Collection', pluralLabel: 'Collections', children: ['section'], carriesProse: false,
      numbered: false, numberLabel: 'Collection', numberScope: 'parent' },
    { key: 'section', label: 'Section', pluralLabel: 'Sections', children: ['poem'], carriesProse: false,
      numbered: true, numberLabel: 'Section', numberScope: 'parent' },
    { key: 'poem', label: 'Poem', pluralLabel: 'Poems', children: [], carriesProse: true,
      numbered: false, numberLabel: 'Poem', numberScope: 'parent' },
  ],
  // A list of posts, and a post MAY have sections. Both carry prose, so planting
  // stops at the post and a short one needs none; a long one gets headed
  // sections instead of numbered paragraphs pretending to be them, which is
  // what an outline written without this level looked like.
  blog: [
    { key: 'post', label: 'Post', pluralLabel: 'Posts', children: ['section'], carriesProse: true,
      numbered: false, numberLabel: 'Post', numberScope: 'parent' },
    { key: 'section', label: 'Section', pluralLabel: 'Sections', children: [], carriesProse: true,
      numbered: false, numberLabel: 'Section', numberScope: 'parent' },
  ],
  journalism: [
    { key: 'article', label: 'Article', pluralLabel: 'Articles', children: [], carriesProse: true,
      numbered: false, numberLabel: 'Article', numberScope: 'parent' },
  ],
  /**
   * RETIRED (epic #48): shortform video is now a script shaped as a series of
   * episodes with digital content creation on, and migration 000044 moved
   * every project of this type. Kept so a stored row still reads.
   *
   * The model this entry encoded — one project per SHOW, with seasons as
   * folders inside it (Decision ecd751fc) — is superseded too (Decision
   * 5f9ed1a3, epic #47): the show is a SERIES and each season a project. The
   * reasons ecd751fc gave did not go away; they became requirements the series
   * now meets. One cast for every season: entities can belong to the series
   * (000045), so there is one Sal, never a copy per season. One set of rules:
   * the bible lives on the series (#524). And stale-shot detection that sees
   * every season reads the series' cast. What forced the change was scale in
   * the writing view (epic #46) and that a season is the unit a writer, a
   * plan and a share actually work in.
   */
  'shortform-video': [
    { key: 'season', label: 'Season', pluralLabel: 'Seasons', children: ['episode'], carriesProse: false,
      numbered: true, numberLabel: 'Season', numberScope: 'parent' },
    { key: 'episode', label: 'Episode', pluralLabel: 'Episodes', children: ['shot'], carriesProse: false,
      numbered: true, numberLabel: 'Ep.', numberScope: 'parent' },
    { key: 'shot', label: 'Shot', pluralLabel: 'Shots', children: [], carriesProse: true,
      numbered: true, numberLabel: 'Shot', numberScope: 'parent', produced: true },
  ],
  // A compendium's structure arrives from an imported StoryBundle rather than
  // being authored level by level.
  compendium: [
    { key: 'chapter', label: 'Chapter', pluralLabel: 'Chapters', children: ['scene'], carriesProse: true,
      numbered: true, numberLabel: 'Ch.', numberScope: 'project' },
    { key: 'scene', label: 'Scene', pluralLabel: 'Scenes', children: [], carriesProse: true,
      numbered: false, numberLabel: 'Scene', numberScope: 'parent' },
  ],
};

/**
 * A SCRIPT's levels, which its SHAPE decides rather than its type (epic #48).
 *
 * Feature and parts share one chain: a part of a work in parts IS a feature,
 * written as one (Dune Part One). What differs is only whether the project
 * sits in a series, which the levels do not see. A season of a show is
 * episode → scene.
 *
 * Scenes are numbered the way each form numbers them: a feature runs its
 * scenes straight through the film ("Sc. 47"), a TV script restarts them in
 * every episode.
 */
const SCRIPT_SCENE_CHILDREN: readonly NodeType[] = [];

const SCRIPT_SHAPE_LEVELS: Record<ScriptShape, readonly NodeTypeDefinition[]> = (() => {
  const feature: readonly NodeTypeDefinition[] = [
    { key: 'act', label: 'Act', pluralLabel: 'Acts', children: ['sequence'], carriesProse: false,
      numbered: true, numberLabel: 'Act', numberScope: 'parent' },
    { key: 'sequence', label: 'Sequence', pluralLabel: 'Sequences', children: ['scene'], carriesProse: false,
      numbered: false, numberLabel: 'Seq.', numberScope: 'parent' },
    { key: 'scene', label: 'Scene', pluralLabel: 'Scenes', children: SCRIPT_SCENE_CHILDREN, carriesProse: true,
      numbered: true, numberLabel: 'Sc.', numberScope: 'project' },
  ];
  return {
    feature,
    parts: feature,
    // No SEASON level: a season is a PROJECT, the show is the series that
    // holds them (Decision 5f9ed1a3, epic #47). A show made the old way, with
    // seasons as folders, moves through the split (showsplit, #529), and the
    // season number comes from the project's place in the series.
    series: [
      { key: 'episode', label: 'Episode', pluralLabel: 'Episodes', children: ['scene'], carriesProse: false,
        numbered: true, numberLabel: 'Ep.', numberScope: 'parent' },
      { key: 'scene', label: 'Scene', pluralLabel: 'Scenes', children: SCRIPT_SCENE_CHILDREN, carriesProse: true,
        numbered: true, numberLabel: 'Sc.', numberScope: 'parent' },
    ],
  };
})();

/**
 * The level digital content creation adds: a SHOT, under every scene, in every
 * shape (decided 2026-10-16, to standardise — a short-form episode is
 * episode → scene → shot like any other). It is the only PRODUCED level, so with
 * production off a script has no level that may carry a production status, and
 * the API refuses one; switching it off hides shots without deleting them.
 */
const SHOT_DEFINITION: NodeTypeDefinition = {
  key: 'shot', label: 'Shot', pluralLabel: 'Shots', children: [], carriesProse: true,
  numbered: true, numberLabel: 'Shot', numberScope: 'parent', produced: true,
};

/**
 * The storyboard's shot (epic #56): a storyboarded script that is not
 * producing draws its board on the same shot level production uses (Decision
 * 1d59ef3b), so switching production on later adopts those shots and their
 * stills rather than adding a second picture level beside them. Only
 * `produced` differs: without production a shot holds no prompt, take or
 * production status, and the API refuses one.
 */
const BOARD_SHOT_DEFINITION: NodeTypeDefinition = { ...SHOT_DEFINITION, produced: false };

/**
 * The level a STORY's storyboard adds: a frame under the lowest level that
 * carries prose (epic #56; task #749) — a scene, or a chapter written with no
 * scenes beneath it.
 * It carries prose because its description is its document — the same rule
 * every other level follows, and the one the editor, versions and search
 * already understand. Numbered per scene ("Frame 3"), derived by the API and
 * never typed. Comic panels (epic #57) build on it.
 */
export const FRAME_DEFINITION: NodeTypeDefinition = {
  key: 'frame', label: 'Frame', pluralLabel: 'Frames', children: [], carriesProse: true,
  numbered: true, numberLabel: 'Frame', numberScope: 'parent',
};

/** Levels with `child` made the only child of every scene, and defined after them. */
const underScenes = (
  levels: readonly NodeTypeDefinition[],
  child: NodeTypeDefinition
): readonly NodeTypeDefinition[] => [
  ...levels.map((d) => (d.key === 'scene' ? { ...d, children: [child.key] } : d)),
  child,
];

/**
 * Levels with a story's FRAME a child of every level that carries prose, after
 * its conventional child, and defined after them (task #749; owner's decision
 * 2026-11-24).
 *
 * A novel written in chapters with no scenes has no scene to hold a frame, so
 * the frame sits under the lowest level that carries prose: a scene where
 * there are scenes, the chapter where there are none. Which node actually
 * holds a board's frames is the board's question (`boardGroups`), since a
 * book can be both at once; the registry only says a frame belongs under
 * either. A folder level (a Part) holds none.
 *
 * Not for a script: its shots go under scenes in every shape (Decision
 * a861d717), which is `underScenes`.
 */
const underProseLevels = (
  levels: readonly NodeTypeDefinition[],
  child: NodeTypeDefinition
): readonly NodeTypeDefinition[] => [
  ...levels.map((d) => (d.carriesProse ? { ...d, children: [...d.children, child.key] } : d)),
  child,
];

/** The scene a script's prose lives in, given a shot level beneath it. */
const withShots = (levels: readonly NodeTypeDefinition[]): readonly NodeTypeDefinition[] =>
  underScenes(levels, SHOT_DEFINITION);

interface ScriptLevelSet {
  written: readonly NodeTypeDefinition[];
  /** Storyboard on, production off: shots that are drawn, not generated. */
  boarded: readonly NodeTypeDefinition[];
  produced: readonly NodeTypeDefinition[];
}

// One array per (shape, switches), built once, so a caller that memoises on
// the registry's answer sees the same array every render.
const SCRIPT_LEVELS: Record<ScriptShape, ScriptLevelSet> = Object.fromEntries(
  (Object.keys(SCRIPT_SHAPE_LEVELS) as ScriptShape[]).map((shape) => [
    shape,
    {
      written: SCRIPT_SHAPE_LEVELS[shape],
      boarded: underScenes(SCRIPT_SHAPE_LEVELS[shape], BOARD_SHOT_DEFINITION),
      produced: withShots(SCRIPT_SHAPE_LEVELS[shape]),
    },
  ])
) as Record<ScriptShape, ScriptLevelSet>;

/**
 * A script's levels for one shape and its two switches. Production wins:
 * a producing script's shots are produced whether or not its storyboard is on.
 */
export const getScriptLevels = (
  shape: string | null | undefined,
  production: boolean,
  storyboard = false
): readonly NodeTypeDefinition[] => {
  const levels = SCRIPT_LEVELS[isScriptShape(shape) ? shape : DEFAULT_SCRIPT_SHAPE];
  if (production) return levels.produced;
  return storyboard ? levels.boarded : levels.written;
};

/**
 * A SHORT STORY's levels: scenes, and nothing above them (epic #55). A novel
 * and a novella share the novel's chain. A short story planted with "Part I /
 * Chapter 1" is the wrong book, which is why length is a shape rather than a
 * profile field.
 */
const SHORT_STORY_LEVELS: readonly NodeTypeDefinition[] = [
  { key: 'scene', label: 'Scene', pluralLabel: 'Scenes', children: [], carriesProse: true,
    numbered: false, numberLabel: 'Scene', numberScope: 'parent' },
];

// Built once, for the same reason as SCRIPT_LEVELS.
const BOARDED_SHORT_STORY_LEVELS = underProseLevels(SHORT_STORY_LEVELS, FRAME_DEFINITION);
const BOARDED_NOVEL_LEVELS = underProseLevels(NODE_TYPES.novel, FRAME_DEFINITION);

/**
 * A story's levels for one length, with frames under its prose levels when
 * the storyboard is on. Anything but a short story is a novel's chain.
 */
const getStoryLevels = (shape: string | null | undefined, storyboard = false): readonly NodeTypeDefinition[] => {
  if (shape === 'short-story') return storyboard ? BOARDED_SHORT_STORY_LEVELS : SHORT_STORY_LEVELS;
  return storyboard ? BOARDED_NOVEL_LEVELS : NODE_TYPES.novel;
};

/**
 * A document's levels: its form's (epic #55). A missing or unknown form reads
 * as the first, which is what the Go registry falls back to as well.
 */
const getDocumentLevels = (shape: string | null | undefined): readonly NodeTypeDefinition[] => {
  const form = isDocumentForm(shape) ? shape : DOCUMENT_FORMS[0];
  return NODE_TYPES[FORM_VOCABULARY[form] as Exclude<Vocabulary, 'script' | 'comic' | 'campaign'>];
};

/**
 * A comic's PANEL (epic #57): a storyboard frame by another name. Its
 * description is its own document, it is numbered per page ("Panel 3"), and it
 * is a picture level, so its words are not manuscript words
 * (`isPictureNodeType`). Lettering (#708) will sit beside the frame's fields.
 */
export const PANEL_DEFINITION: NodeTypeDefinition = {
  ...FRAME_DEFINITION,
  key: 'panel', label: 'Panel', pluralLabel: 'Panels', numberLabel: 'Panel',
};

/**
 * The level a panel sits under carries prose (a page's notes, a webtoon
 * episode's), as a storyboarded story's scene does above its frames. So
 * planting stops there and never plants a panel, the way it never plants a
 * frame, and the writing view has a section to open. Pages restart in every
 * chapter or issue ("Page 4"); manga chapters run on across volumes, as they
 * are published.
 */
const COMIC_PAGE: NodeTypeDefinition = {
  key: 'page', label: 'Page', pluralLabel: 'Pages', children: ['panel'], carriesProse: true,
  numbered: true, numberLabel: 'Page', numberScope: 'parent',
};

const COMIC_FORM_LEVELS: Record<ComicForm, readonly NodeTypeDefinition[]> = {
  manga: [
    { key: 'volume', label: 'Volume', pluralLabel: 'Volumes', children: ['chapter'], carriesProse: false,
      numbered: true, numberLabel: 'Vol.', numberScope: 'parent' },
    { key: 'chapter', label: 'Chapter', pluralLabel: 'Chapters', children: ['page'], carriesProse: false,
      numbered: true, numberLabel: 'Ch.', numberScope: 'project' },
    COMIC_PAGE,
    PANEL_DEFINITION,
  ],
  // One vertical scroll: no pages, so the panels sit straight in the episode.
  webtoon: [
    { key: 'episode', label: 'Episode', pluralLabel: 'Episodes', children: ['panel'], carriesProse: true,
      numbered: true, numberLabel: 'Ep.', numberScope: 'parent' },
    PANEL_DEFINITION,
  ],
  'graphic-novel': [
    { key: 'chapter', label: 'Chapter', pluralLabel: 'Chapters', children: ['page'], carriesProse: false,
      numbered: true, numberLabel: 'Ch.', numberScope: 'parent' },
    COMIC_PAGE,
    PANEL_DEFINITION,
  ],
  // A run of issues may sit in a series, as a show's seasons do (epic #47);
  // the levels do not see that.
  'comic-book': [
    { key: 'issue', label: 'Issue', pluralLabel: 'Issues', children: ['page'], carriesProse: false,
      numbered: true, numberLabel: 'Issue', numberScope: 'parent' },
    COMIC_PAGE,
    PANEL_DEFINITION,
  ],
};

/**
 * A comic's levels: its form's (epic #57). A missing or unknown form reads as
 * the first, matching the Go registry's fallback; the API refuses a comic with
 * no form, so nothing should store one.
 */
const getComicLevels = (shape: string | null | undefined): readonly NodeTypeDefinition[] =>
  COMIC_FORM_LEVELS[isComicForm(shape) ? shape : COMIC_FORMS[0]];

/**
 * What a game master prepares under a scene or a session (epic #75). Each is
 * prose and MANUSCRIPT, not a picture level: read-aloud text and a handout are
 * words the table hears or holds, and an encounter's prose is the game
 * master's notes. An encounter's structured half (who fights, the stakes) will
 * live in `metadata.encounter`, beside its document, not in it.
 *
 * Encounters restart in every scene ("Encounter 2"); handouts run across the
 * whole campaign, because the table refers to "Handout 7" weeks later.
 * Read-aloud text is not numbered: it is read where it sits, never cited.
 */
const CAMPAIGN_LEAVES: readonly NodeType[] = ['encounter', 'read-aloud', 'handout'];

const CAMPAIGN_LEAF_LEVELS: readonly NodeTypeDefinition[] = [
  { key: 'encounter', label: 'Encounter', pluralLabel: 'Encounters', children: [], carriesProse: true,
    numbered: true, numberLabel: 'Encounter', numberScope: 'parent' },
  { key: 'read-aloud', label: 'Read-aloud', pluralLabel: 'Read-alouds', children: [], carriesProse: true,
    numbered: false, numberLabel: 'Read-aloud', numberScope: 'parent' },
  { key: 'handout', label: 'Handout', pluralLabel: 'Handouts', children: [], carriesProse: true,
    numbered: true, numberLabel: 'Handout', numberScope: 'project' },
];

/** A campaign's scene: unnumbered, as a story's is; a writer names a scene. */
const CAMPAIGN_SCENE: NodeTypeDefinition = {
  key: 'scene', label: 'Scene', pluralLabel: 'Scenes', children: CAMPAIGN_LEAVES, carriesProse: true,
  numbered: false, numberLabel: 'Scene', numberScope: 'parent',
};

/**
 * A session: one night at the table. Its document is the game master's notes
 * and log, so it carries prose, and sessions count across the whole campaign
 * ("Session 12"), however the chapters fall.
 */
const CAMPAIGN_SESSION: NodeTypeDefinition = {
  key: 'session', label: 'Session', pluralLabel: 'Sessions', children: CAMPAIGN_LEAVES, carriesProse: true,
  numbered: true, numberLabel: 'Session', numberScope: 'project',
};

/**
 * Each campaign shape's levels. The PLANTED chain comes first, as in every
 * other list here: planting cuts after the first level that carries prose, so
 * a one-shot plants scenes, an adventure chapters → scenes, a sandbox sessions.
 *
 * In a one-shot and an adventure the session comes LAST, after the leaves.
 * That is how it is offered at the root without being planted: the root's
 * options are its conventional child (the first level), then every level no
 * other level holds, which is the session, then the rest of the shape
 * (`getNodeTypeOptions`, #1007), and planting never reaches past
 * the first prose level. Being a level of the shape is also what gives it its
 * "Session 3" in the Go numbering, which looks a level up by structure.
 */
const CAMPAIGN_SHAPE_LEVELS: Record<CampaignShape, readonly NodeTypeDefinition[]> = {
  'one-shot': [CAMPAIGN_SCENE, ...CAMPAIGN_LEAF_LEVELS, CAMPAIGN_SESSION],
  adventure: [
    { key: 'chapter', label: 'Chapter', pluralLabel: 'Chapters', children: ['scene'], carriesProse: false,
      numbered: true, numberLabel: 'Ch.', numberScope: 'parent' },
    CAMPAIGN_SCENE,
    ...CAMPAIGN_LEAF_LEVELS,
    CAMPAIGN_SESSION,
  ],
  sandbox: [CAMPAIGN_SESSION, ...CAMPAIGN_LEAF_LEVELS],
};

/**
 * A campaign's levels: its shape's (epic #75). A missing or unknown shape
 * reads as the first, matching the Go registry's fallback; the API refuses a
 * campaign with no shape, so nothing should store one.
 */
const getCampaignLevels = (shape: string | null | undefined): readonly NodeTypeDefinition[] =>
  CAMPAIGN_SHAPE_LEVELS[isCampaignShape(shape) ? shape : CAMPAIGN_SHAPES[0]];

/**
 * The PICTURE levels: a storyboard frame and a comic panel. Each describes a
 * picture in its own document rather than holding manuscript, so it is in no
 * word count, no draft section, no outline row and no gap, and the export
 * leaves it out (Decision 83aa524b). The API's `writingtypes.pictureLevels` is
 * the same set; a third picture level is one entry in each.
 */
export const PICTURE_NODE_TYPES: readonly NodeType[] = [FRAME_DEFINITION.key, PANEL_DEFINITION.key];

/** Whether a node type describes a picture rather than holding manuscript. */
export const isPictureNodeType = (nodeType: string | undefined | null): boolean =>
  (PICTURE_NODE_TYPES as readonly (string | undefined | null)[]).includes(nodeType);

/**
 * The levels that are OFF THE WRITING VIEW'S PAGE: the picture levels, and a
 * script's SHOT (#861, Design 542488e3 §2/§7, answers 1, 6 and 7).
 *
 * A script's screenplay is written in its scene, and the scene's shots are
 * cards beneath it, in every script, producing or storyboarded alike. So a
 * shot is no draft section, no outline row, in no word or page count the
 * writing view takes, and in no gap, exactly as a frame is not. Unlike a
 * frame it stays a produced, numbered level with a document of its own (what
 * the shot shows), worked on in the Shot tab, the Cut and the Storyboard.
 *
 * Deliberately NOT `PICTURE_NODE_TYPES`: that set is what the API leaves out
 * of every total (`writingtypes.pictureLevels`) and the export leaves out of
 * Markdown, and this is a writing-view rule only.
 */
export const OFF_PAGE_NODE_TYPES: readonly NodeType[] = [...PICTURE_NODE_TYPES, SHOT_DEFINITION.key];

/** Whether a node type stays off the writing view's page. See `OFF_PAGE_NODE_TYPES`. */
export const isOffPageNodeType = (nodeType: string | undefined | null): boolean =>
  (OFF_PAGE_NODE_TYPES as readonly (string | undefined | null)[]).includes(nodeType);

/**
 * Whether a node is ON the writing view's page: a section, an outline row, a
 * paragraph, words and pages to count, somewhere a gap can be. Everything but
 * an off-page level, so a block under a shot still passes; a caller that
 * groups blocks by their section leaves those out by their parent's absence.
 */
export const isOnThePage = (node: { nodeType?: string | null }): boolean => !isOffPageNodeType(node.nodeType);

/**
 * Whether a project PRODUCES anything: digital content creation, which a
 * shortform show always has and a script has when its switch is on (epic #48).
 *
 * Asked of the registry — does any level carry a production status — rather
 * than of a writing type, so a type that gains production later needs no new
 * check anywhere this is called.
 */
export const hasProduction = (ref: StructureRef | undefined): boolean =>
  Boolean(ref && getNodeTypes(ref).some((d) => d.produced));

/**
 * Whether a project is written an episode at a time: its levels have an
 * episode. A shortform show, and a script in the series shape.
 */
export const isEpisodic = (ref: StructureRef | undefined): boolean =>
  Boolean(ref && getNodeTypes(ref).some((d) => d.key === 'episode'));

/**
 * The ITEM level of each vocabulary that has one (epic E:106, T:1214): the
 * level whose nodes are things of their own, written, finished and published
 * separately — a blog's posts, a journalist's articles, a collection's poems
 * (DEC:317). A project of items opens on ONE of them, lists them in a
 * switcher, and calls the whole project "All posts" rather than "Whole post".
 *
 * A book's chapters and a show's episodes are not items BY DEFAULT: they are
 * pieces of one work, which the whole-manuscript view is right for. A writer
 * who wants one chapter at a time says so per project (`ItemLevelSetting`,
 * T:1222), and that is the same mechanism with a different level, not a
 * second one.
 *
 * Adding a structure is one line here.
 *
 * Kept beside the registry rather than as a flag on `NodeTypeDefinition`, so
 * the API's generated copy of NODE_TYPES (and so what the MCP connector reads)
 * does not change: an item is a way of SHOWING a level, not a fact about it.
 */
const ITEM_LEVELS: Partial<Record<Vocabulary, NodeType>> = {
  blog: 'post',
  journalism: 'article',
  poetry: 'poem',
};

/**
 * A project's own choice of item level (T:1222, DEC:317: "any project can
 * scope to a section"), stored in the writing environment
 * (`lib/writing-environment.ts` `itemLevelSettingOf`):
 *
 * - a level key ('chapter', 'episode', 'poem'): open one of those at a time;
 * - `WHOLE_MANUSCRIPT`: explicitly off, even where the structure has a default;
 * - undefined: never chosen, so the structure's default (`ITEM_LEVELS`) holds.
 *
 * A key that is not one of `itemLevelChoices` for the structure (the project
 * changed type since, or a hand-edited blob) reads as unset rather than as
 * off: the default is the safer guess than either a level the structure lacks
 * or the whole of a blog.
 */
export const WHOLE_MANUSCRIPT = 'whole';
/** A level key, or `WHOLE_MANUSCRIPT`; a string because it is read back from a stored blob. */
export type ItemLevelSetting = string;

/** The structure's default item level, ignoring any choice the project made. */
const defaultItemLevelOf = (ref: StructureRef): NodeTypeDefinition | undefined => {
  const key = ITEM_LEVELS[vocabularyFor(ref)];
  return key ? getNodeTypes(ref).find((d) => d.key === key) : undefined;
};

/**
 * The levels a project may open one at a time: every level that can hold
 * other sections on the page (the same reading of `children` as the "Show
 * only" button's obvious rule, components/editor/split/focus.ts), plus the
 * structure's default item level, which may hold none (a poem). In the
 * registry's order, top level first. Never a block or an off-page level (a
 * shot, a frame, a panel): those are not on the page to open.
 */
export const itemLevelChoices = (ref: StructureRef | undefined): readonly NodeTypeDefinition[] => {
  if (!ref) return [];
  const fallback = defaultItemLevelOf(ref);
  return getNodeTypes(ref).filter(
    (d) =>
      !isBlockNodeType(d.key) &&
      !isOffPageNodeType(d.key) &&
      (d.key === fallback?.key ||
        d.children.some((child) => !isBlockNodeType(child) && !isOffPageNodeType(child)))
  );
};

/**
 * A project's EFFECTIVE item level: its own choice if it made a valid one,
 * else its structure's default. The definition, so a caller has the level's
 * own words ("Chapter", "Chapters") and never names a writing type. Undefined
 * when the project shows the whole manuscript: by choice, or because its
 * structure has no default (a novel, a paper, a script).
 *
 * Every reader of "one item at a time" (the landing rule, the switcher, the
 * Overview's list, "All chapters", "+ Chapter" as a sibling, focus's way back)
 * asks this, so a novel set to chapters behaves as a blog does with posts.
 */
export const itemLevelOf = (
  ref: StructureRef | undefined,
  setting?: ItemLevelSetting | null
): NodeTypeDefinition | undefined => {
  if (!ref) return undefined;
  if (setting === WHOLE_MANUSCRIPT) return undefined;
  if (setting) {
    const chosen = itemLevelChoices(ref).find((d) => d.key === setting);
    if (chosen) return chosen;
  }
  return defaultItemLevelOf(ref);
};

/**
 * Which writing type's VOCABULARY a request uses — its prompts, scene
 * questions, selection operations, interview topics (epic #48, task #536).
 *
 * A script is written as a screenplay is, so it reads screenplay words; a SHOT
 * in a produced script is a generated clip, so it reads shortform video's. With
 * no node in question (the kickoff interview), a produced series reads as a
 * show and anything else as a script. Every other type is its own vocabulary.
 */
export const vocabularyFor = (ref: StructureRef | undefined, nodeType?: string): Vocabulary => {
  if (!ref) return 'novel';
  const structure = toStructure(ref);
  // A story of any length reads as fiction; a document reads as its form.
  if (structure.writingType === 'story') return 'novel';
  if (structure.writingType === 'document') {
    return FORM_VOCABULARY[isDocumentForm(structure.shape) ? structure.shape : DOCUMENT_FORMS[0]];
  }
  if (structure.writingType !== 'script') return structure.writingType;
  if (!hasProduction(ref)) return 'script';
  if (nodeType !== undefined) return nodeType === 'shot' ? 'shortform-video' : 'script';
  return structure.shape === 'series' ? 'shortform-video' : 'script';
};

/**
 * What a PROJECT-level vocabulary table accepts: a vocabulary key, or a
 * project's structure. A bare `'story'` or `'document'` is not a vocabulary,
 * so it does not compile: for a Document the answer is its form's.
 */
export type VocabularyRef = Vocabulary | ProjectStructure;

/**
 * The vocabulary a PROJECT-level table reads: UI words, pane tabs, link terms.
 *
 * `vocabularyFor` with one difference: a script reads its own entry whatever
 * it produces. That function answers what a request's PROMPT should speak, and
 * reads a produced series as a show; a project's chrome has a `script` entry
 * that already covers production, and switching it to the show's would rename
 * a season's cast drawer the moment production is turned on.
 */
export const projectVocabulary = (ref: VocabularyRef): Vocabulary => {
  if (typeof ref === 'string') return ref;
  return ref.writingType === 'script' ? 'script' : vocabularyFor(ref);
};

/** Every level any script shape may have, for questions the shape cannot change. */
const ALL_SCRIPT_LEVELS: readonly NodeTypeDefinition[] = [
  ...getScriptLevels('feature', true),
  ...getScriptLevels('series', true).filter((d) => d.key === 'episode'),
];

/** Each level once, first definition winning. */
const distinctLevels = (lists: readonly (readonly NodeTypeDefinition[])[]): readonly NodeTypeDefinition[] => {
  const seen = new Set<string>();
  return lists.flat().filter((d) => (seen.has(d.key) ? false : (seen.add(d.key), true)));
};

/**
 * Every level any shape of a shaped type may have. For the two questions a
 * bare type may still ask — a level's label, and whether it carries prose —
 * where shapes that share a level agree about it. They do not always (an
 * academic section carries prose, a poetry section does not; a report's
 * section and a paper's both do), so where they disagree the first shape wins.
 */
const ALL_SHAPE_LEVELS: Record<ShapedWritingType, readonly NodeTypeDefinition[]> = {
  script: ALL_SCRIPT_LEVELS,
  story: distinctLevels(STORY_SHAPES.map((shape) => getStoryLevels(shape, true))),
  document: distinctLevels(DOCUMENT_FORMS.map(getDocumentLevels)),
  comic: distinctLevels(COMIC_FORMS.map(getComicLevels)),
  campaign: distinctLevels(CAMPAIGN_SHAPES.map(getCampaignLevels)),
};

const isShaped = (type: WritingType | undefined): type is ShapedWritingType =>
  type === 'script' || type === 'story' || type === 'document' || type === 'comic' || type === 'campaign';

/**
 * Every structural level for a project, outermost first.
 *
 * Takes the project's STRUCTURE, not only its writing type: a script's levels
 * are its shape's, plus shots when production is on; a story's are its
 * length's, a document's its form's. See `StructureRef` for why
 * a bare `'script'` does not compile.
 */
export const getNodeTypes = (ref: StructureRef): readonly NodeTypeDefinition[] => {
  const { writingType, shape, production, storyboard } = toStructure(ref);
  if (writingType === 'script') return getScriptLevels(shape, production === true, storyboard === true);
  if (writingType === 'story') return getStoryLevels(shape, storyboard === true);
  if (writingType === 'document') return getDocumentLevels(shape);
  if (writingType === 'comic') return getComicLevels(shape);
  if (writingType === 'campaign') return getCampaignLevels(shape);
  return NODE_TYPES[writingType] ?? NODE_TYPES.novel;
};

/** The definition for one type within a project's structure, if it has one. */
export const getNodeTypeDefinition = (
  ref: StructureRef,
  nodeType: string
): NodeTypeDefinition | undefined =>
  isGroupNodeType(nodeType)
    ? GROUP_DEFINITION
    : getNodeTypes(ref).find((d) => d.key === nodeType);

/** What belongs at the project root — the outermost level. */
export const getRootNodeType = (ref: StructureRef): NodeType =>
  getNodeTypes(ref)[0]?.key ?? 'generic';

/**
 * The type a plain "new document" should take: the outermost level that
 * actually carries prose. For a novel that is `chapter`, not `part`.
 */
export const getDefaultNodeType = (ref: StructureRef): NodeType =>
  getNodeTypes(ref).find((d) => d.carriesProse)?.key ?? 'generic';

/** The conventional children of a type — what `children` declares, no more. */
export const getChildNodeTypes = (
  ref: StructureRef,
  parentType?: string
): readonly NodeType[] => {
  if (!parentType) return [getRootNodeType(ref)];
  return getNodeTypeDefinition(ref, parentType)?.children ?? [];
};

/**
 * The levels the writing view's outline offers to add under a node, one
 * "+ <level>" button each: every conventional child that is a ROW of the
 * outline. Paragraphs are made by typing, and an off-page level (a frame, a
 * panel, a shot) is added from its own strip, since the outline cannot show it.
 *
 * Every child, not the first (T:1074). A campaign's scene and session hold
 * three kinds of thing (an encounter, read-aloud text, a handout), and taking
 * the first left a game master no way to make a read-aloud or a handout at
 * all. Every other level declares one on-page child, so it still gets one
 * button.
 */
export const getAddableChildNodeTypes = (ref: StructureRef, parentType: string): readonly NodeType[] =>
  getChildNodeTypes(ref, parentType).filter((t) => !isBlockNodeType(t) && !isOffPageNodeType(t));

/**
 * The types a writing type holds no prose in by default — its folders.
 *
 * A Part, an Act, a Collection. Note this is per writing type and not a
 * property of the name: poetry's `section` is a container while academic's
 * carries prose, so asking "is a section a folder" has no answer without
 * knowing what is being written.
 */
export const getContainerNodeTypes = (ref: StructureRef): NodeType[] =>
  getNodeTypes(ref)
    .filter((d) => !d.carriesProse)
    .map((d) => d.key);

/**
 * Every type that may be created under a parent, CONVENTIONAL ONES FIRST.
 *
 * The distinction from `getChildNodeTypes` is the whole point: `children` says
 * what usually goes here, and this says what is *allowed* — which is everything
 * the writing type has a word for. The registry is advisory by design ("a
 * writer who wants to split a scene should not be blocked by a UI vocabulary")
 * and `nodes` is one recursive table with an open-TEXT type, so a UI that
 * offered only `children` would be inventing a restriction neither the schema
 * nor the registry imposes.
 *
 * Ordering carries the recommendation instead: the conventional child is the
 * default, the rest are available underneath, and a group comes last — it is
 * allowed anywhere and never the thing a writer usually means.
 *
 * At the ROOT, a level that no other level holds comes straight after the
 * conventional one: it can only ever be made at the top, so it is the second
 * thing anyone adds there. A campaign's session is the one such level (epic
 * #75, design §5: "the shape's own level first, then Session"); in a one-shot
 * the registry lists it after the leaves, because planting reads that order
 * and must stop at the scene.
 */
export const getNodeTypeOptions = (
  ref: StructureRef,
  parentType?: string
): NodeType[] => {
  const levels = getNodeTypes(ref);
  const conventional = getChildNodeTypes(ref, parentType);
  const rest = levels.map((d) => d.key).filter((key) => !conventional.includes(key));
  if (!parentType) {
    const held = new Set(levels.flatMap((d) => d.children));
    const topOnly = rest.filter((key) => !held.has(key));
    return [...conventional, ...topOnly, ...rest.filter((key) => held.has(key)), GROUP_DEFINITION.key];
  }
  return [...conventional, ...rest, GROUP_DEFINITION.key];
};

/**
 * Human label for a type. Falls back to title-casing the raw value so an
 * unrecognised type from an import still renders as something readable rather
 * than as a blank.
 *
 * The one registry question a bare `'script'` may ask: a level is called the
 * same thing in every shape (a scene is a Scene), so the label needs no shape.
 */
export const getNodeTypeLabel = (nodeType: string, ref?: WritingType | ProjectStructure): string => {
  if (isGroupNodeType(nodeType)) return GROUP_DEFINITION.label;
  const writingType = typeof ref === 'string' ? ref : ref?.writingType;
  const own: readonly NodeTypeDefinition[] | undefined =
    typeof ref === 'object'
      ? getNodeTypes(ref)
      : isShaped(writingType)
        ? ALL_SHAPE_LEVELS[writingType]
        : writingType
          ? getNodeTypes(writingType)
          : undefined;
  const known = own?.find((d) => d.key === nodeType);
  if (known) return known.label;
  for (const definitions of [...Object.values(NODE_TYPES), ALL_SCRIPT_LEVELS, ALL_SHAPE_LEVELS.comic, ALL_SHAPE_LEVELS.campaign]) {
    const match = definitions.find((d) => d.key === nodeType);
    if (match) return match.label;
  }
  const plain = CODE_WORD_NODE_TYPE_LABELS[nodeType];
  if (plain) return plain;
  return nodeType
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
};

/**
 * Node types that are our words rather than a writer's, and what a writer
 * reads instead (plain-word guide, task #775). Title-casing them would print
 * "Block" or "Generic" in a list of chapters. An item whose level is unknown is
 * an "Item" (Decision 1).
 */
const CODE_WORD_NODE_TYPE_LABELS: Record<string, string> = {
  [BLOCK_NODE_TYPE]: 'Paragraph',
  generic: 'Item',
  node: 'Item',
  container: 'Folder',
};

/**
 * Whether a type is part of a writing type's declared vocabulary.
 *
 * Advisory only. The API stores whatever it is given, so this drives UI
 * affordances rather than rejecting data.
 */
export const isKnownNodeType = (ref: StructureRef, nodeType: string): boolean =>
  getNodeTypeDefinition(ref, nodeType) !== undefined;

/** Whether a newly created node of this type should start with a document. */
export const nodeTypeCarriesProse = (ref: WritingType | ProjectStructure, nodeType: string): boolean =>
  // Another question the shape cannot change: act, sequence and episode are
  // folders in every shape, and scene and shot carry prose in all of them.
  (typeof ref === 'string' && isShaped(ref)
    ? ALL_SHAPE_LEVELS[ref].find((d) => d.key === nodeType)
    : getNodeTypeDefinition(ref as StructureRef, nodeType))
    ?.carriesProse ?? true;

/**
 * Every structure the registry distinguishes: each writing type once, and a
 * script once per shape with production off and on. For a caller that has to
 * cover the whole vocabulary — the API's generated copy, and the tests that
 * check every chain — rather than one project.
 */
export const everyStructure = (writingTypes: readonly WritingType[]): ProjectStructure[] =>
  writingTypes.flatMap((writingType): ProjectStructure[] => {
    // Every combination of the switches, so the API can look any project's
    // up. A script producing with and without its storyboard resolves to the
    // same levels; it is listed twice so that lookup is an exact match.
    if (writingType === 'script') {
      return SCRIPT_SHAPES.flatMap((shape) => [
        { writingType, shape, production: false, storyboard: false },
        { writingType, shape, production: true, storyboard: false },
        { writingType, shape, production: false, storyboard: true },
        { writingType, shape, production: true, storyboard: true },
      ]);
    }
    if (writingType === 'story') {
      return STORY_SHAPES.flatMap((shape) => [
        { writingType, shape, production: false, storyboard: false },
        { writingType, shape, production: false, storyboard: true },
      ]);
    }
    if (writingType === 'document') return DOCUMENT_FORMS.map((shape) => ({ writingType, shape, production: false }));
    if (writingType === 'comic') return COMIC_FORMS.map((shape) => ({ writingType, shape, production: false }));
    if (writingType === 'campaign') return CAMPAIGN_SHAPES.map((shape) => ({ writingType, shape, production: false }));
    return [{ writingType, shape: null, production: false }];
  });
