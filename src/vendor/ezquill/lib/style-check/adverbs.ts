/**
 * Which words are -ly adverbs, WITHOUT the dictionary (E:96, T:1162).
 *
 * The heuristic: a word of four letters or more ending in "ly" is an adverb,
 * unless it is on the exception list below. The list is ours, written for this
 * module: common words that end in "ly" and are not adverbs — nouns ("family",
 * "lily"), verbs ("reply", "apply"), and the adjectives English builds with
 * -ly ("friendly", "lonely", "lovely", "ugly"), which are the near-misses that
 * matter most, because "looked lovely" is not a weak verb propped up by an
 * adverb. Words used both ways ("daily", "early") are listed too: as an
 * opener or after a verb they read as time, not manner, which is not what
 * these rules are about.
 *
 * Once loaded, the dictionary (T:1163, ./dictionary.ts) replaces this with
 * the lexicon's own adverbs, by passing a different `AdverbOracle`; no rule
 * changes.
 */
import type { AdverbOracle } from './types';

export const NOT_ADVERBS: ReadonlySet<string> = new Set([
  // Nouns and names
  'family', 'lily', 'belly', 'jelly', 'rally', 'bully', 'holly', 'folly', 'gully', 'tally', 'ally',
  'july', 'italy', 'sicily', 'anomaly', 'monopoly', 'homily', 'assembly', 'butterfly', 'dragonfly',
  'firefly', 'gadfly', 'melancholy', 'doily', 'filly', 'sally', 'billy', 'molly', 'kelly', 'emily',
  'polly', 'dolly', 'jolly', 'rely', 'reply', 'supply', 'apply', 'comply', 'imply',
  'multiply', 'dally', 'sully',
  // Adjectives built with -ly
  'ugly', 'holy', 'only', 'friendly', 'unfriendly', 'lonely', 'lovely', 'silly', 'curly', 'burly',
  'surly', 'hilly', 'chilly', 'frilly', 'woolly', 'wily', 'oily', 'smelly', 'bubbly', 'wobbly',
  'cuddly', 'prickly', 'crinkly', 'wrinkly', 'sickly', 'sprightly', 'costly', 'deadly', 'elderly',
  'orderly', 'disorderly', 'cowardly', 'scholarly', 'motherly', 'fatherly', 'brotherly', 'sisterly',
  'neighborly', 'neighbourly', 'worldly', 'heavenly', 'earthly', 'ghostly', 'ghastly', 'beastly',
  'princely', 'stately', 'comely', 'homely', 'lowly', 'manly', 'womanly', 'kingly', 'queenly',
  'saintly', 'lively', 'timely', 'untimely', 'courtly', 'gentlemanly', 'miserly', 'likely',
  'unlikely', 'northerly', 'southerly', 'easterly', 'westerly', 'grisly', 'gnarly', 'pearly',
  'measly', 'portly', 'shapely', 'unsightly', 'unseemly', 'seemly', 'leisurely', 'kindly', 'goodly',
  'jowly', 'bristly', 'gangly', 'scaly', 'steely', 'wooly', 'mealy', 'godly', 'ungodly',
  // Time words: "a daily walk", "arrived early"
  'early', 'daily', 'hourly', 'nightly', 'weekly', 'fortnightly', 'monthly', 'quarterly', 'yearly',
]);

const MIN_LENGTH = 4;

/** The -ly heuristic with the exception list: the oracle until the dictionary loads (./dictionary.ts). */
export const heuristicAdverbOracle: AdverbOracle = {
  isAdverb(word: string): boolean {
    return word.length >= MIN_LENGTH && word.endsWith('ly') && !NOT_ADVERBS.has(word);
  },
};
