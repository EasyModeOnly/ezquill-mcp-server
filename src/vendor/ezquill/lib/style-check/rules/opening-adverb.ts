/**
 * opening-adverb (E:96): a sentence that opens on an -ly adverb ("Suddenly,
 * the door opened."). The adverb tells the reader how to feel about the
 * sentence before the sentence has had a chance to do it.
 *
 * Which words are adverbs is the `AdverbOracle`'s call, so "Early the next
 * morning" and "Only she knew" are not flagged by the heuristic, and the
 * lexicon (T:1163) can replace it. "All of a sudden" is listed by hand: it is
 * the same opener spelt as a phrase.
 */
import { PhraseList } from '../match';
import type { StyleRule } from '../types';

const PHRASE_OPENERS = new PhraseList(['all of a sudden', 'all at once']);

export const openingAdverb: StyleRule = {
  id: 'opening-adverb',
  label: 'Opening adverb',
  check(sentences, ctx) {
    return sentences.flatMap((s) => {
      const phrase = PHRASE_OPENERS.opening(s);
      const first = s.words[0];
      const span = phrase ?? (first && ctx.adverbs.isAdverb(first.lower) ? first : null);
      if (!span) return [];
      const word = ctx.text.slice(span.start, span.end);
      return [
        ctx.finding(
          s,
          span,
          `The sentence opens on "${word}", telling the reader how to take it before it happens.`,
          'Cut it, or let the sentence show it.',
        ),
      ];
    });
  },
};

