/**
 * Core writing types and their configurations
 *
 * Follows Single Responsibility Principle:
 * - Only handles writing type definitions and basic configurations
 * - No UI, Firebase, or business logic concerns
 */

/**
 * Supported writing types that determine UI, tools, and features
 */
export type WritingType =
  | 'novel'       // Long-form fiction with chapters, characters, world-building
  | 'academic'    // Research papers, essays, academic writing
  | 'blog'        // Blog posts, articles, online content
  | 'screenplay'  // Scripts for film, TV, theater
  | 'poetry'      // Poetry and verse
  | 'business'    // Reports, proposals, professional documents
  | 'journalism'  // News articles, features, investigative pieces
  | 'technical'    // Documentation, tutorials, technical content
  | 'compendium'   // AI-generated story worlds from Resonance Engine
  | 'shortform-video' // Generated video shorts: episodes of shots, prompts compiled from the cast
  | 'script'      // Film, TV and generated shows: one type with a SHAPE, and production as a switch
  | 'story'       // Fiction of any length, hand-written or started from a generated world (epic #55)
  | 'document'    // Non-fiction prose; its FORM (paper, article, post, report, documentation) is its shape
  | 'comic'       // Pages and panels; its FORM (manga, webtoon, graphic novel, comic book) is its shape (epic #57)
  | 'campaign';   // A tabletop RPG campaign, 5e-compatible; its SHAPE (one-shot, adventure, sandbox) picks its levels (epic #75)

/**
 * How a script is divided (epic #48, Decision 9908e78d).
 *
 * A screenplay and a generated short are both a script; what told them apart
 * is now two properties of the project rather than its type:
 *
 * - `feature`: one film. Act → sequence → scene, in one project.
 * - `parts`: one part of a work in parts (Dune Part One). The feature's chain;
 *   the part is a project inside a series (epic #47).
 * - `series`: one season of a show. Episode → scene; the season is a project
 *   inside the show's series.
 *
 * Every other writing type has exactly one shape, and stores none.
 */
export type ScriptShape = 'feature' | 'parts' | 'series';

export const SCRIPT_SHAPES: readonly ScriptShape[] = ['feature', 'parts', 'series'];

/** The shape a script takes when none was chosen. */
export const DEFAULT_SCRIPT_SHAPE: ScriptShape = 'feature';

export const isScriptShape = (value: unknown): value is ScriptShape =>
  typeof value === 'string' && (SCRIPT_SHAPES as readonly string[]).includes(value);

/**
 * How long a story is (epic #55). Novel and novella share the novel's chain,
 * Part → Chapter → Scene; a short story is a run of scenes with no chapters.
 * The shape is stored even where it does not change the levels, so every
 * reader asks one field rather than some asking the shape and some a profile.
 */
export type StoryShape = 'novel' | 'novella' | 'short-story';

export const STORY_SHAPES: readonly StoryShape[] = ['novel', 'novella', 'short-story'];

export const isStoryShape = (value: unknown): value is StoryShape =>
  typeof value === 'string' && (STORY_SHAPES as readonly string[]).includes(value);

/**
 * What kind of document a Document project is (epic #55). Each form is one of
 * the writing types the consolidation folded in, and keeps its levels, its
 * words and its prompts: see `FORM_VOCABULARY`.
 *
 * Order matters: the first is what a row with no form reads as, matching the
 * Go registry's fallback to its first variant. Nothing should store one, since
 * the API refuses a Document without a form.
 */
export type DocumentForm = 'paper' | 'article' | 'post' | 'report' | 'documentation';

export const DOCUMENT_FORMS: readonly DocumentForm[] = ['paper', 'article', 'post', 'report', 'documentation'];

export const isDocumentForm = (value: unknown): value is DocumentForm =>
  typeof value === 'string' && (DOCUMENT_FORMS as readonly string[]).includes(value);

/**
 * What kind of comic a Comic project is (epic #57). The four chains differ, so
 * like a Document's form it is required (the API refuses a comic without one):
 *
 * - `manga`: volume → chapter → page → panel, read right to left.
 * - `webtoon`: episode → panel, one vertical scroll with no pages.
 * - `graphic-novel`: chapter → page → panel.
 * - `comic-book`: issue → page → panel. A run of issues may sit in a series,
 *   as a show's seasons do (epic #47).
 *
 * Every form reads one vocabulary, `comic`: what differs between them is the
 * levels, not the words a prompt speaks. Reading direction is a display fact
 * for the page views (#709) and is not stored.
 */
export type ComicForm = 'manga' | 'webtoon' | 'graphic-novel' | 'comic-book';

export const COMIC_FORMS: readonly ComicForm[] = ['manga', 'webtoon', 'graphic-novel', 'comic-book'];

export const isComicForm = (value: unknown): value is ComicForm =>
  typeof value === 'string' && (COMIC_FORMS as readonly string[]).includes(value);

/**
 * How a Campaign is built (epic #75, task #944). A tabletop RPG campaign,
 * 5e-compatible; the three shapes are three ways a game master prepares:
 *
 * - `one-shot`: one evening's game, a run of scenes.
 * - `adventure`: chapter → scene, a published-module shape.
 * - `sandbox`: session → whatever the table reached that night. The session
 *   is the planted level and carries the game master's notes.
 *
 * Under a scene or a session sit encounters, read-aloud text and handouts. A
 * session is also offered at the root of a one-shot or an adventure, unplanted
 * (see `node-types.ts`), because a game master running a module keeps session
 * logs beside its chapters. Like a Document's form it is required: the API
 * refuses a campaign with none, since no one shape is the obvious default.
 */
export type CampaignShape = 'one-shot' | 'adventure' | 'sandbox';

export const CAMPAIGN_SHAPES: readonly CampaignShape[] = ['one-shot', 'adventure', 'sandbox'];

export const isCampaignShape = (value: unknown): value is CampaignShape =>
  typeof value === 'string' && (CAMPAIGN_SHAPES as readonly string[]).includes(value);

/**
 * The rules a Campaign is written against (`projects.ruleset`, epic #75). One
 * today: the System Reference Document 5.2, which is what makes a campaign
 * 5e-compatible without naming anybody's trademark (Decision 253). The API
 * defaults a campaign's to it on create and refuses it on any other type.
 */
export type CampaignRuleset = 'srd-5.2';

export const CAMPAIGN_RULESETS: readonly CampaignRuleset[] = ['srd-5.2'];

/** The ruleset a campaign is given when none is named. */
export const DEFAULT_CAMPAIGN_RULESET: CampaignRuleset = 'srd-5.2';

export const isCampaignRuleset = (value: unknown): value is CampaignRuleset =>
  typeof value === 'string' && (CAMPAIGN_RULESETS as readonly string[]).includes(value);

/** Any writing type's shape. Which values a project may hold depends on its type. */
export type ProjectShape = ScriptShape | StoryShape | DocumentForm | ComicForm | CampaignShape;

/**
 * The writing types whose levels and words depend on their SHAPE, so a bare
 * value of one does not say enough to answer a structural question.
 */
export type ShapedWritingType = 'script' | 'story' | 'document' | 'comic' | 'campaign';

/** Each shaped type's shapes, the default (what a missing shape reads as) first. */
export const SHAPES_BY_TYPE: Record<ShapedWritingType, readonly ProjectShape[]> = {
  script: SCRIPT_SHAPES,
  story: STORY_SHAPES,
  document: DOCUMENT_FORMS,
  comic: COMIC_FORMS,
  campaign: CAMPAIGN_SHAPES,
};

export const isShapedWritingType = (type: WritingType): type is ShapedWritingType =>
  type === 'script' || type === 'story' || type === 'document' || type === 'comic' || type === 'campaign';

/**
 * The VOCABULARY a structure reads: which per-type entry its prompts, words,
 * scene questions, templates and node tabs come from.
 *
 * It is the old fine-grained writing types, kept as keys because each one is a
 * form that still exists: a Document shaped as a paper reads `academic`, a
 * produced shot reads `shortform-video`. Ask `vocabularyFor(structure)`; never
 * index a vocabulary table with `project.writingType`, which for a Story or a
 * Document names no entry.
 *
 * A Comic is its own vocabulary whatever its form (epic #57): a manga and a
 * webtoon differ in levels, not in the words a writer of either uses. So is a
 * Campaign (epic #75), for the same reason: a one-shot and a sandbox are
 * prepared in the same words.
 */
export type Vocabulary = Exclude<WritingType, 'story' | 'document'>;

/** The vocabulary each Document form reads. */
export const FORM_VOCABULARY: Record<DocumentForm, Vocabulary> = {
  paper: 'academic',
  article: 'journalism',
  post: 'blog',
  report: 'business',
  documentation: 'technical',
};

/**
 * The writing types epic #55 folded into Story and Document, and the structure
 * each became. Migration 000062 moved every project and series of them; the
 * values stay in the Postgres enum because a value cannot be dropped, and the
 * API refuses them for new projects.
 *
 * The wizard offers the four types themselves since #698; this map is what
 * reads a stray row of an old type as what it became (`projectTypeOf`), and
 * what the services fold an old type to before the API sees it.
 */
export const FOLDED_WRITING_TYPES: Partial<Record<WritingType, { writingType: 'story' | 'document'; shape: StoryShape | DocumentForm }>> = {
  novel: { writingType: 'story', shape: 'novel' },
  compendium: { writingType: 'story', shape: 'novel' },
  academic: { writingType: 'document', shape: 'paper' },
  journalism: { writingType: 'document', shape: 'article' },
  blog: { writingType: 'document', shape: 'post' },
  business: { writingType: 'document', shape: 'report' },
  technical: { writingType: 'document', shape: 'documentation' },
};

/**
 * What decides a project's levels: its writing type, plus its shape for a
 * script, a story or a document, and for a script whether digital content
 * creation (production) is switched on. Production adds the shot level under
 * every scene.
 *
 * `storyboard` (epic #56) adds a picture level under every scene of a story or
 * a script: a FRAME in a story, and in a script the SHOT, never a frame
 * (Decision 1d59ef3b), so a script has one picture level whichever switch put
 * it there. A storyboarded script's shots are not PRODUCED unless production is
 * on as well: no prompts, takes or production status.
 */
export interface ProjectStructure {
  writingType: WritingType;
  shape?: ProjectShape | null;
  production?: boolean;
  storyboard?: boolean;
}

/**
 * What the level registry accepts: a whole structure, or a bare writing type
 * for any type whose levels the type alone decides.
 *
 * The SHAPED types are excluded from the bare form ON PURPOSE. A caller holding
 * only `writingType` would otherwise get the default shape for every one,
 * silently: a season of episodes would be offered acts, and every Document
 * would be a paper. Excluding them makes that caller a compile error, so every
 * one has to pass the project.
 */
export type StructureRef = Exclude<WritingType, ShapedWritingType> | ProjectStructure;

/** A project's structure, from anything carrying its four fields. */
export const structureOf = (project: {
  writingType: WritingType;
  shape?: ProjectShape | string | null;
  production?: boolean;
  storyboard?: boolean;
}): ProjectStructure => ({
  writingType: project.writingType,
  shape: (project.shape as ProjectShape | null | undefined) ?? null,
  production: project.production === true,
  storyboard: project.storyboard === true,
});

/** Normalise either form of StructureRef to a structure. */
export const toStructure = (ref: StructureRef): ProjectStructure =>
  typeof ref === 'string' ? { writingType: ref, shape: null, production: false } : ref;

/**
 * Base writing type metadata that all types share
 */
export interface WritingTypeMetadata {
  name: string;
  icon: string;
  description: string;
  terminology: WritingTypeTerminology;
}

/**
 * Terminology adaptation for different writing types
 */
export interface WritingTypeTerminology {
  project: string;    // "Novel Project", "Research Project", etc.
  work: string;       // "Book", "Paper", "Post", etc.
  content: string;    // "Chapter", "Section", "Scene", etc.
  structure: string;  // "Chapter Structure", "Academic Structure", etc.
}

/**
 * Writing type configuration interface
 *
 * Follows Open/Closed Principle:
 * - Open for extension (new writing types)
 * - Closed for modification (existing types don't change)
 */
export interface WritingTypeConfig<T = unknown> {
  writingType: WritingType;
  metadata: WritingTypeMetadata;
  tools: string[];
  templates: string[];
  aiPromptFocus: string;
  referenceTypes: string[];
  contextCardTypes: string[];

  // Type-specific configuration (follows ISP)
  specificConfig?: T;
}

// ==========================================
// WRITING TYPE SPECIFIC CONFIGURATIONS
// ==========================================

/**
 * Novel-specific configuration
 */
export interface NovelConfig {
  structure: 'linear' | 'non-linear' | 'experimental';
  plannedChapters?: number;
  targetWordCount?: number;
  povStyle: 'first' | 'third-limited' | 'third-omniscient' | 'multiple';
  tenseStyle: 'past' | 'present' | 'mixed';
  hasEpilogue: boolean;
  hasPrologue: boolean;
}

/**
 * Academic-specific configuration
 */
export interface AcademicConfig {
  citationStyle: 'apa' | 'mla' | 'chicago' | 'harvard' | 'ieee';
  paperType: 'research' | 'essay' | 'thesis' | 'dissertation' | 'review';
  targetWordCount?: number;
  requiresAbstract: boolean;
  requiresBibliography: boolean;
  maxSources?: number;
}

/**
 * Blog-specific configuration
 */
export interface BlogConfig {
  platform?: string;
  targetWordCount?: number;
  seoOptimization: boolean;
  monetization: boolean;
  targetReadingTime?: number; // minutes
  categories?: string[];
}

/**
 * Screenplay-specific configuration
 */
export interface ScreenplayConfig {
  format: 'feature' | 'short' | 'tv-episode' | 'tv-pilot' | 'stage-play';
  targetPageCount?: number;
  actStructure: '2-act' | '3-act' | '5-act' | 'custom';
  genre: string;
  logline?: string;
}

/**
 * Poetry-specific configuration
 */
export interface PoetryConfig {
  style: 'free-verse' | 'formal' | 'prose-poetry' | 'experimental';
  collection: boolean; // Is this a collection of poems?
  targetPoemCount?: number;
  themes?: string[];
}

/**
 * Business-specific configuration
 */
export interface BusinessConfig {
  documentType: 'report' | 'proposal' | 'memo' | 'presentation' | 'other';
  targetAudience: 'internal' | 'external' | 'executive' | 'technical';
  formality: 'formal' | 'semi-formal' | 'casual';
  hasExecutiveSummary: boolean;
}

/**
 * Journalism-specific configuration
 */
export interface JournalismConfig {
  articleType: 'news' | 'feature' | 'opinion' | 'investigative' | 'interview';
  targetWordCount?: number;
  publicationTarget?: string;
  deadlineType: 'breaking' | 'daily' | 'weekly' | 'monthly';
  requiresFactChecking: boolean;
}

/**
 * Technical-specific configuration
 */
export interface TechnicalConfig {
  documentType: 'api-docs' | 'tutorial' | 'user-guide' | 'specification' | 'other';
  targetAudience: 'beginner' | 'intermediate' | 'advanced' | 'mixed';
  includesCode: boolean;
  versionTracking: boolean;
  requiresReview: boolean;
}

/**
 * Shortform-video configuration.
 *
 * These are the generation parameters a PERSON states for the whole show, and
 * nothing else. Anything a shot decides for itself — its duration, whether audio
 * is generated, which preset was declined — is derived per shot by the prompt
 * compiler from that shot's own records, and putting a project-level copy here
 * would be a second answer to a question the compiler already answers.
 */
export interface ShortformVideoConfig {
  /** Delivery aspect. 9:16 for vertical shorts. */
  aspectRatio: '9:16' | '16:9' | '1:1';
  /** The generation model shots are submitted to, e.g. `seedance_2_0`. */
  renderModel: string;
  /**
   * The model's per-clip ceiling in seconds, and the reason an episode is N
   * clips stitched rather than one render. `seedance_2_0` clamps to [4, 15];
   * a request below the floor is silently raised and billed at the floor.
   */
  maxClipSeconds: number;
  /** Billing rate, for the per-episode cost rollup. `seedance_2_0` is 9. */
  creditsPerSecond?: number;
  /** Target finished length, across all clips. */
  targetDurationSeconds?: number;
  genre?: string;
}

/**
 * Comic configuration (epic #57). Empty on purpose: what a comic asks for at
 * creation waits for the Comic Design (#706). Its form is `projects.shape`,
 * never a field here.
 */
export interface ComicConfig {
  genre?: string;
}

/**
 * Campaign configuration (epic #75). Empty on purpose, as a comic's was: what
 * a campaign asks for at creation waits for the wizard (#947). Its shape is
 * `projects.shape` and its ruleset `projects.ruleset`, never fields here.
 */
export interface CampaignConfig {
  genre?: string;
}

/**
 * Resonance-specific configuration (AI-generated story worlds)
 */
export interface ResonanceConfig {
  bundleVersion?: number;
  eraPreset?: string;
  worldName?: string;
  totalTicks?: number;
  qualityScore?: number;
  hasWasmSupport: boolean;
  apiUrl?: string;
}

// ==========================================
// TYPE UNIONS FOR TYPE SAFETY
// ==========================================

/**
 * Union of all specific configurations
 */
export type SpecificWritingConfig =
  | NovelConfig
  | AcademicConfig
  | BlogConfig
  | ScreenplayConfig
  | PoetryConfig
  | BusinessConfig
  | JournalismConfig
  | TechnicalConfig
  | ResonanceConfig
  | ShortformVideoConfig
  | ComicConfig
  | CampaignConfig;

/**
 * Typed writing type configurations
 */
export type TypedWritingTypeConfig =
  | WritingTypeConfig<NovelConfig>
  | WritingTypeConfig<AcademicConfig>
  | WritingTypeConfig<BlogConfig>
  | WritingTypeConfig<ScreenplayConfig>
  | WritingTypeConfig<PoetryConfig>
  | WritingTypeConfig<BusinessConfig>
  | WritingTypeConfig<JournalismConfig>
  | WritingTypeConfig<TechnicalConfig>
  | WritingTypeConfig<ResonanceConfig>
  | WritingTypeConfig<ShortformVideoConfig>
  | WritingTypeConfig<ComicConfig>
  | WritingTypeConfig<CampaignConfig>;

// ==========================================
// UTILITY TYPES
// ==========================================

/**
 * Extract specific config type from writing type
 */
export type ConfigForWritingType<T extends WritingType> =
  T extends 'novel' ? NovelConfig :
  T extends 'academic' ? AcademicConfig :
  T extends 'blog' ? BlogConfig :
  T extends 'screenplay' ? ScreenplayConfig :
  T extends 'poetry' ? PoetryConfig :
  T extends 'business' ? BusinessConfig :
  T extends 'journalism' ? JournalismConfig :
  T extends 'technical' ? TechnicalConfig :
  T extends 'compendium' ? ResonanceConfig :
  T extends 'shortform-video' ? ShortformVideoConfig :
  T extends 'script' ? ScreenplayConfig :
  T extends 'story' ? NovelConfig :
  T extends 'document' ? AcademicConfig :
  T extends 'comic' ? ComicConfig :
  T extends 'campaign' ? CampaignConfig :
  never;

/**
 * Writing type validation utilities
 */
export const WRITING_TYPES: readonly WritingType[] = [
  'novel',
  'academic',
  'blog',
  'screenplay',
  'poetry',
  'business',
  'journalism',
  'technical',
  'compendium',
  'shortform-video',
  'script',
  'story',
  'document',
  'comic',
  'campaign'
] as const;

/**
 * Writing types the wizard no longer offers (epic #48): both became `script`.
 * Their projects are migrated (000044) and the values stay in the enum, which
 * Postgres cannot drop a value from, so this is what keeps them out of the
 * creation cards and the type switcher.
 *
 * The seven types epic #55 folded are NOT here, though no project may be one
 * either: they are `FOLDED_WRITING_TYPES`, and `isRetiredWritingType` refuses
 * both.
 */
export const RETIRED_WRITING_TYPES: readonly WritingType[] = ['screenplay', 'shortform-video'];

/**
 * Whether a project may be created as, or converted to, this writing type. The
 * API's `writingtypes.ReplacementFor` is the same rule.
 */
export const isRetiredWritingType = (type: WritingType): boolean =>
  RETIRED_WRITING_TYPES.includes(type) || FOLDED_WRITING_TYPES[type] !== undefined;

export const isValidWritingType = (type: string): type is WritingType =>
  WRITING_TYPES.includes(type as WritingType);