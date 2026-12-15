/**
 * The style check's defaults per project type (E:96; decided in T:1160).
 *
 * One table keyed by the project type the rest of the app uses
 * (`ProjectType`, lib/types/core/project-types.ts), read by the engine and by
 * the settings screen. A project's own settings always go on top
 * (`resolveStyleOptions`'s overrides), so changing a default here never
 * changes a project the writer has already set up.
 *
 * - DEC:333, which rules are on: all eight for Story and Document; a light
 *   set of three for Script and Campaign (dummy-subject, opening-adverb,
 *   weak-verb-adverb); none for Poetry and Comic, where the tool is still
 *   offered and the writer switches rules on. A Document's forms (paper,
 *   article, …) share its row; a form could get its own later without a new
 *   mechanism.
 * - DEC:335, repeated-opener: three in a row.
 * - DEC:336, dialogue: skipped, double quotes only; single quotes are a
 *   project switch.
 * - DEC:339, your-phrases: ON in every type, including Poetry and Comic. Its
 *   list starts empty, so it finds nothing until the writer writes one, and a
 *   writer who has listed their own phrases has already asked for them.
 *
 * A Document may also introduce a list with "There are three reasons:" (the
 * near-miss E:96 names), which is `allowListLeadIn`, not a rule switch.
 */
import { projectTypeOf, type ProjectType } from '@/lib/types/core/project-types';
import type { StyleCheckOptions } from './types';

/** The project types, as the style check keys them. */
export type StyleWritingType = ProjectType;

/** The eight built-in rules (E:96). */
export const BUILT_IN_RULES = [
  'vague-attribution',
  'dummy-subject',
  'opening-adverb',
  'weak-verb-adverb',
  'filler-preamble',
  'hedge',
  'dictionary-opening',
  'repeated-opener',
] as const;

/** The writer's own list (DEC:339), a rule of its own. */
export const YOUR_PHRASES_RULE = 'your-phrases';

/** DEC:333's light set, for Script and Campaign. */
export const LIGHT_RULES: readonly string[] = ['dummy-subject', 'opening-adverb', 'weak-verb-adverb'];

const rulesOn = (on: readonly string[]): Readonly<Record<string, boolean>> => ({
  ...Object.fromEntries(BUILT_IN_RULES.map((id) => [id, on.includes(id)])),
  [YOUR_PHRASES_RULE]: true,
});

/** Which rules are on, per project type (DEC:333). */
export const STYLE_ENABLED_BY_TYPE: Readonly<Record<StyleWritingType, Readonly<Record<string, boolean>>>> = {
  story: rulesOn(BUILT_IN_RULES),
  document: rulesOn(BUILT_IN_RULES),
  script: rulesOn(LIGHT_RULES),
  campaign: rulesOn(LIGHT_RULES),
  poetry: rulesOn([]),
  comic: rulesOn([]),
};

/** The options every type starts from: Story's. */
export const STYLE_DEFAULTS: StyleCheckOptions = {
  enabled: STYLE_ENABLED_BY_TYPE.story,
  skipDialogue: true,
  skipSingleQuotes: false,
  repeatedOpenerThreshold: 3,
  allowListLeadIn: false,
  yourPhrases: [],
};

/** What each project type changes from `STYLE_DEFAULTS`. */
export const STYLE_BY_TYPE: Readonly<Record<StyleWritingType, Partial<StyleCheckOptions>>> = {
  story: {},
  document: { allowListLeadIn: true },
  script: { enabled: STYLE_ENABLED_BY_TYPE.script },
  campaign: { enabled: STYLE_ENABLED_BY_TYPE.campaign },
  poetry: { enabled: STYLE_ENABLED_BY_TYPE.poetry },
  comic: { enabled: STYLE_ENABLED_BY_TYPE.comic },
};

/**
 * The options for a project, with its own settings on top. `writingType` is
 * a project type or any stored writing type (a folded or retired one reads as
 * what it became, through `projectTypeOf`); absent means Story's defaults.
 * `enabled` merges per rule rather than replacing the map, so a project that
 * switched one rule off keeps every other default.
 */
export function resolveStyleOptions(
  writingType?: StyleWritingType | string,
  overrides: Partial<StyleCheckOptions> = {},
): StyleCheckOptions {
  const byType = writingType ? STYLE_BY_TYPE[projectTypeOf(writingType)] : {};
  return {
    ...STYLE_DEFAULTS,
    ...byType,
    ...overrides,
    enabled: { ...STYLE_DEFAULTS.enabled, ...byType.enabled, ...overrides.enabled },
  };
}

/** @deprecated The defaults are decided (T:1160): use `STYLE_ENABLED_BY_TYPE.story`. */
export const PROVISIONAL_ENABLED = STYLE_ENABLED_BY_TYPE.story;
/** @deprecated The defaults are decided (T:1160): use `STYLE_DEFAULTS`. */
export const PROVISIONAL_DEFAULTS = STYLE_DEFAULTS;
/** @deprecated The defaults are decided (T:1160): use `STYLE_BY_TYPE`. */
export const PROVISIONAL_BY_WRITING_TYPE = STYLE_BY_TYPE;
