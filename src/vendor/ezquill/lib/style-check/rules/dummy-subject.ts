/**
 * dummy-subject (E:96): a sentence that opens on an empty subject — "There
 * was…", "It was cold…" — so the real subject arrives late or not at all.
 *
 * Two shapes, both at the opening only:
 *
 * - THERE + a form of "be": "There was a knock." Not flagged when the
 *   sentence is a list lead-in ("There are three reasons: …") and
 *   `allowListLeadIn` is on, which the provisional defaults turn on for a
 *   Document only (./defaults.ts, T:1160).
 * - IT + is/was + a noun or adjective: "It was cold.", "It was a dark night."
 *   Not flagged when what follows is a verb ("It was raining", "It was
 *   decided"), a preposition ("It was in the drawer"), or when the sentence
 *   is a CLEFT — "It was Anna who opened the door", "It was then that she
 *   knew" — where "it" is doing real work: pointing at the thing being
 *   singled out.
 *
 * Without a dictionary the noun-or-adjective test is the negative one above:
 * anything that is not visibly a verb form or a function word. T:1163 can
 * tighten it with parts of speech.
 */
import type { Sentence, StyleContext, StyleRule, Word } from '../types';

const THERE_BE = new Set(['is', 'are', 'was', 'were']);
const THERE_CONTRACTED = new Set(["there's", "there're"]);
const IT_BE = new Set(['is', 'was', "isn't", "wasn't"]);
const IT_CONTRACTED = new Set(["it's"]);

/** Words after "it was" that make it a verb, a place or a clause, not a quality. */
const NOT_A_COMPLEMENT = new Set([
  'about', 'above', 'across', 'after', 'against', 'along', 'among', 'around', 'as', 'at', 'because',
  'before', 'behind', 'below', 'beneath', 'beside', 'between', 'beyond', 'by', 'down', 'during',
  'for', 'from', 'how', 'if', 'in', 'inside', 'into', 'like', 'near', 'of', 'off', 'on', 'onto',
  'out', 'outside', 'over', 'since', 'through', 'to', 'toward', 'towards', 'under', 'until', 'up',
  'upon', 'what', 'when', 'where', 'whether', 'which', 'while', 'who', 'why', 'with', 'within',
  'without', 'been', 'being', 'be',
]);

/** -ing words that are nouns, not progressives: "It was nothing." */
const ING_NOUNS = new Set([
  'nothing', 'something', 'anything', 'everything', 'morning', 'evening', 'thing', 'king', 'ring',
  'spring', 'string', 'wing', 'ceiling', 'building', 'beginning', 'ending', 'feeling', 'wedding',
  'meeting', 'darling', 'sibling', 'pudding', 'blessing', 'warning', 'boring', 'amazing',
  'interesting', 'exciting', 'charming', 'stunning', 'terrifying', 'frightening', 'surprising',
  'disappointing', 'confusing', 'thrilling', 'tempting', 'daunting', 'overwhelming',
]);
/** -ed words that are adjectives, not passives: "It was red." is short anyway. */
const ED_ADJECTIVES = new Set(['wicked', 'naked', 'sacred', 'rugged', 'crooked', 'jagged', 'ragged', 'beloved', 'hundred', 'kindred']);

/** A cleft's focus: someone or something singled out. */
const PRONOUNS = new Set(['i', 'me', 'you', 'he', 'him', 'she', 'her', 'we', 'us', 'they', 'them']);
const DETERMINERS = new Set(['the', 'a', 'an', 'his', 'her', 'their', 'my', 'our', 'your', 'its', 'this', 'that', 'these', 'those']);
const ADVERB_FOCUS = new Set(['then', 'only', 'here', 'there', 'not', 'now', 'precisely', 'exactly', 'just']);
const CLEFT_LINK = new Set(['who', 'whom', 'that']);
const CLEFT_WINDOW = 7;

const isProperNoun = (w: Word) => w.text[0] !== w.text[0].toLowerCase();

function isCleft(words: readonly Word[], focus: number): boolean {
  const f = words[focus];
  if (!(isProperNoun(f) || PRONOUNS.has(f.lower) || DETERMINERS.has(f.lower) || ADVERB_FOCUS.has(f.lower))) return false;
  for (let i = focus + 1; i < Math.min(words.length, focus + CLEFT_WINDOW); i++) {
    if (CLEFT_LINK.has(words[i].lower)) return true;
  }
  return false;
}

function isComplement(w: Word): boolean {
  if (NOT_A_COMPLEMENT.has(w.lower)) return false;
  if (w.lower.endsWith('ing') && w.lower.length > 4 && !ING_NOUNS.has(w.lower)) return false;
  if (w.lower.endsWith('ed') && w.lower.length > 4 && !ED_ADJECTIVES.has(w.lower)) return false;
  return true;
}

/** "There are three reasons: …" — a colon within a few words of the opening. */
function isListLeadIn(ctx: StyleContext, s: Sentence, after: number): boolean {
  const colon = ctx.text.indexOf(':', after);
  if (colon < 0 || colon >= s.end) return false;
  return s.words.filter((w) => w.start >= after && w.end <= colon).length <= 6;
}

function thereSpan(s: Sentence): number {
  const [w0, w1] = s.words;
  if (THERE_CONTRACTED.has(w0.lower)) return 1;
  if (w0.lower === 'there' && w1 && THERE_BE.has(w1.lower)) return 2;
  return 0;
}

function itSpan(s: Sentence): number {
  const [w0, w1] = s.words;
  if (IT_CONTRACTED.has(w0.lower)) return 1;
  if (w0.lower === 'it' && w1 && IT_BE.has(w1.lower)) return 2;
  return 0;
}

export const dummySubject: StyleRule = {
  id: 'dummy-subject',
  label: 'Dummy subject',
  check(sentences, ctx) {
    return sentences.flatMap((s) => {
      if (s.words.length === 0) return [];
      const there = thereSpan(s);
      if (there) {
        const span = { start: s.words[0].start, end: s.words[there - 1].end };
        if (ctx.options.allowListLeadIn && isListLeadIn(ctx, s, span.end)) return [];
        return [
          ctx.finding(
            s,
            span,
            `"${ctx.text.slice(span.start, span.end)}" holds the sentence's place without saying anything.`,
            'Start with what was there, doing something.',
          ),
        ];
      }
      const it = itSpan(s);
      if (!it) return [];
      let focus = it;
      if (s.words[focus]?.lower === 'not') focus++;
      const f = s.words[focus];
      if (!f || !isComplement(f) || isCleft(s.words, focus)) return [];
      const span = { start: s.words[0].start, end: s.words[it - 1].end };
      return [
        ctx.finding(
          s,
          span,
          `"${ctx.text.slice(span.start, span.end)}" is an empty subject; the real one comes later.`,
          `Make the thing that was "${f.text}" the subject.`,
        ),
      ];
    });
  },
};
