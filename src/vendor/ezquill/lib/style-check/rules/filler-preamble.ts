/**
 * filler-preamble (E:96): words that announce a point instead of making it
 * ("It's important to note that…", "As we all know…"). Delete them and the
 * sentence usually says the same thing, sooner.
 *
 * Matched anywhere in a sentence, not only at its opening: "But, needless to
 * say, …" is the same throat-clearing after a conjunction. The list is ours.
 */
import { PhraseList } from '../match';
import type { StyleRule } from '../types';

const PHRASES = [
  "it's important to note", 'it is important to note', "it's important to remember",
  'it is important to remember', "it's worth noting", 'it is worth noting', "it's worth mentioning",
  'it is worth mentioning', 'it should be noted', 'it must be noted', 'it bears mentioning',
  "it's interesting to note", 'it is interesting to note', 'it goes without saying',
  'needless to say', 'as we all know', 'as everyone knows', 'as you know', 'as you may know',
  'as we know', 'the fact of the matter is', 'the fact is that', 'the truth of the matter is',
  'at the end of the day', 'in this day and age', "in today's world", "in today's society",
  'first and foremost', 'all things considered', 'let me be clear', "let's be honest",
  'it is a well-known fact that', "it's a well-known fact that", 'when all is said and done',
];

const ANYWHERE = new PhraseList(PHRASES);

export const fillerPreamble: StyleRule = {
  id: 'filler-preamble',
  label: 'Filler preamble',
  check(sentences, ctx) {
    return sentences.flatMap((s) =>
      ANYWHERE.everywhere(s).map((span) =>
        ctx.finding(
          s,
          span,
          `"${ctx.text.slice(span.start, span.end)}" announces the point instead of making it.`,
          'Cut it and start with the point.',
        ),
      ),
    );
  },
};
