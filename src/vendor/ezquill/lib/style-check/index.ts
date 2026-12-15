/**
 * The style check (E:96): find weak sentences with rules, not AI. Pure and
 * synchronous; nothing leaves the page, and nothing is ever applied (DEC:338).
 *
 * THE API
 *
 *   checkSection(blocks, options?, deps?): Map<blockId, Finding[]>
 *     The entry point. `blocks` are ONE section's block rows in order (a
 *     scene, or a chapter's own paragraphs); a new section is a new call,
 *     which is what resets repeated-opener's count (DEC:335). Every block
 *     gets an entry, empty when clean.
 *   checkBlock(block, options?, deps?): Finding[]        a section of one
 *   checkBlocks(blocks, options?, deps?): Finding[]      checkSection, flattened
 *
 *   styleBlockOf(id, tiptapJson): StyleBlock
 *     A block row as the engine reads it: `plainTextOfJson`'s text, and for a
 *     script's speech block its cue / parenthetical / dialogue line spans.
 *     Offsets in findings index into that text.
 *
 *   resolveStyleOptions(writingType?, overrides?): StyleCheckOptions
 *     The decided defaults for a project type (DEC:333; any stored writing
 *     type is accepted and mapped through `projectTypeOf`), with the
 *     project's own settings on top. `enabled` merges per rule.
 *
 *   loadStyleDictionary(): Promise<StyleDictionary>
 *     The dictionary list (T:1163, DEC:340), fetched lazily as its own chunk.
 *     Pass it as `deps.dictionary`: real adverbs, more plain verbs, and
 *     stronger verbs on weak-verb-adverb findings (`finding.alternatives`).
 *     Without it the engine runs on the heuristic.
 *
 * Options a project can set (StyleCheckOptions): `enabled` per rule id,
 * `skipDialogue`, `skipSingleQuotes` (DEC:336), `repeatedOpenerThreshold`,
 * `allowListLeadIn`, `yourPhrases` (DEC:339: `{ phrase, note? }[]`, at most
 * MAX_YOUR_PHRASES, shown as rule `your-phrases`).
 *
 * A Finding: `{ id, rule, start, end, message, suggestion?, alternatives? }`.
 * `id` is `<blockId>:<rule>:<sentence hash>`, stable across edits elsewhere,
 * for keying dismissals.
 */
export { checkBlock, checkBlocks, checkSection, type CheckDeps, type SectionFindings } from './engine';
export { STYLE_RULES } from './registry';
export {
  BUILT_IN_RULES,
  LIGHT_RULES,
  STYLE_BY_TYPE,
  STYLE_DEFAULTS,
  STYLE_ENABLED_BY_TYPE,
  YOUR_PHRASES_RULE,
  resolveStyleOptions,
  type StyleWritingType,
  // Deprecated aliases of the three above, kept for callers written before
  // the defaults were decided.
  PROVISIONAL_BY_WRITING_TYPE,
  PROVISIONAL_DEFAULTS,
  PROVISIONAL_ENABLED,
} from './defaults';
export { MAX_YOUR_PHRASES } from './rules/your-phrases';
export { heuristicAdverbOracle, NOT_ADVERBS } from './adverbs';
export { createStyleDictionary, loadStyleDictionary, type StyleDictionary, type StyleWordsData } from './dictionary';
export { styleBlockOf } from './blocks';
export { splitSentences } from './sentences';
export { findQuotedSpans } from './quotes';
export { findingId, sentenceHash } from './finding-id';
export type {
  AdverbOracle,
  Finding,
  Sentence,
  Span,
  SpeechLine,
  SpeechSpan,
  StyleBlock,
  StyleCheckOptions,
  StyleContext,
  StylePhrase,
  StyleRule,
  VerbLexicon,
  Word,
} from './types';
