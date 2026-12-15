/**
 * Every style rule, in the order their findings are reported (E:96, T:1162).
 *
 * Adding a rule is a new module under ./rules and one line here; no other
 * rule, and not the engine, changes. Whether a rule RUNS is configuration
 * (`StyleCheckOptions.enabled`, defaults per project type in ./defaults.ts), not
 * membership of this list.
 */
import { dictionaryOpening } from './rules/dictionary-opening';
import { dummySubject } from './rules/dummy-subject';
import { fillerPreamble } from './rules/filler-preamble';
import { hedge } from './rules/hedge';
import { openingAdverb } from './rules/opening-adverb';
import { repeatedOpener } from './rules/repeated-opener';
import { vagueAttribution } from './rules/vague-attribution';
import { weakVerbAdverb } from './rules/weak-verb-adverb';
import { yourPhrases } from './rules/your-phrases';
import type { StyleRule } from './types';

export const STYLE_RULES: readonly StyleRule[] = [
  vagueAttribution,
  dummySubject,
  openingAdverb,
  weakVerbAdverb,
  fillerPreamble,
  hedge,
  dictionaryOpening,
  repeatedOpener,
  yourPhrases,
];
