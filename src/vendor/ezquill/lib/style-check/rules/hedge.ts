/**
 * hedge (E:96): the writer softening their own claim ("I think that…", "In my
 * opinion…"). Readers already know the writer thinks it; saying so makes it
 * sound unsure.
 *
 * Anywhere in a sentence. "I think" and "I believe" are hedges only when a
 * claim follows, so not when they mean the act itself: "I think of her",
 * "I think about it", "I believe in ghosts". "I feel" is a hedge only before
 * "that" or "like"; "I feel cold" is a feeling. The list is ours.
 */
import { matchEverywhere, PhraseList } from '../match';
import type { StyleRule } from '../types';

const PHRASES = [
  'in my opinion', 'in my humble opinion', 'in my view', 'it seems to me', 'it appears to me',
  'i feel that', 'i feel like', 'i would argue', "i'd argue", 'i would say', "i'd say",
  'it could be argued', 'one could argue', 'one might argue', 'i guess', 'i suppose',
  'i am not sure but', "i'm not sure but", 'if you ask me', 'to my mind',
];

const ANYWHERE = new PhraseList(PHRASES);

/**
 * "I think" / "I believe", unless the next word makes it literal, or it is
 * asked about ("What do I think?"). An apostrophe before the "I" blocks it
 * only inside a word: after a space it is an opening single quote, which is
 * narration unless the project counts single quotes as speech.
 */
const BELIEF = /(?<!\b(?:do|did|does|should|would|could|can)\s+)(?<![\p{L}\p{N}])(?<![\p{L}\p{N}]')i\s+(?:think|believe)(?:\s+that)?(?![\p{L}\p{N}])(?!\s+(?:of|about|back|through|over|aloud|hard|in|so|not)\b)/giu;

export const hedge: StyleRule = {
  id: 'hedge',
  label: 'Hedge',
  check(sentences, ctx) {
    return sentences.flatMap((s) =>
      [...ANYWHERE.everywhere(s), ...(s.words.some((w) => w.lower === 'i') ? matchEverywhere(s, BELIEF) : [])]
        .sort((a, b) => a.start - b.start)
        .map((span) =>
          ctx.finding(
            s,
            span,
            `"${ctx.text.slice(span.start, span.end)}" softens your own claim.`,
            'State it plainly; the reader knows it is your view.',
          ),
        ),
    );
  },
};
