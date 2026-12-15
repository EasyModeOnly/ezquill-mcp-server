/**
 * dictionary-opening (E:96): opening on what a dictionary says a word means
 * ("The dictionary defines…", "According to Merriam-Webster…"). It borrows an
 * authority instead of saying what the writer means by the word.
 *
 * Opening only, and only when a dictionary DEFINES something: "The dictionary
 * lay open on the desk" is a dictionary in a scene. The list is ours.
 */
import { matchOpening } from '../match';
import type { StyleRule } from '../types';

const SOURCE =
  "(?:the\\s+)?(?:(?:oxford\\s+english|oxford|cambridge|collins|online|english)\\s+)?dictionary|merriam[-\\s]webster(?:'s)?|webster's(?:\\s+dictionary)?|wikipedia|the\\s+oed";

const OPENING = new RegExp(
  [
    `^(?:${SOURCE})\\s+(?:defines|define|describes|says|tells\\s+us)\\b`,
    `^according\\s+to\\s+(?:${SOURCE})(?![\\p{L}])`,
    `^(?:the\\s+)?(?:dictionary|literal)\\s+definition\\s+of\\b`,
    `^(?:as\\s+)?defined\\s+by\\s+(?:${SOURCE})(?![\\p{L}])`,
  ].join('|'),
  'iu',
);

export const dictionaryOpening: StyleRule = {
  id: 'dictionary-opening',
  label: 'Dictionary opening',
  check(sentences, ctx) {
    return sentences.flatMap((s) => {
      const hit = matchOpening(s, OPENING);
      return hit
        ? [ctx.finding(s, hit, 'Opening on a dictionary definition borrows an authority.', 'Say what you mean by the word.')]
        : [];
    });
  },
};
