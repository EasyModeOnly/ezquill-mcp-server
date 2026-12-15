/**
 * repeated-opener (E:96, DEC:335): a run of consecutive sentences that start
 * with the same word ("I… I… I…", "She… She… She…"), any word, compared
 * without case.
 *
 * The run length is `repeatedOpenerThreshold` (3). The sentence that reaches
 * it and every one after it in the same run are flagged, on the first word;
 * the first two are fine on their own, and underlining them too would mark
 * prose that was right until the third arrived.
 *
 * The run counts ACROSS paragraphs, because one block is one paragraph
 * (Epic #32) and "in a row" stopping at every paragraph break would almost
 * never fire. It lasts for one section (`checkSection`): a new scene or
 * chapter starts the count again. That is why the count lives in
 * `sectionState`, not in a local.
 *
 * With dialogue skipped, speech neither counts toward a run nor breaks one:
 * "She turned. 'Hello.' She sat. She waited." is a run of three Shes with a
 * line of speech in the middle. A script's cue and parenthetical never reach
 * a rule at all.
 */
import type { StyleRule } from '../types';

interface Run {
  word: string;
  count: number;
}

export const repeatedOpener: StyleRule = {
  id: 'repeated-opener',
  label: 'Repeated opener',
  check(sentences, ctx) {
    const threshold = Math.max(2, Math.floor(ctx.options.repeatedOpenerThreshold));
    const run = ctx.sectionState<Run>(() => ({ word: '', count: 0 }));
    return sentences.flatMap((s) => {
      if (s.words.length === 0 || (ctx.options.skipDialogue && s.quoted)) return [];
      const first = s.words[0];
      if (first.lower === run.word) run.count++;
      else {
        run.word = first.lower;
        run.count = 1;
      }
      if (run.count < threshold) return [];
      return [
        ctx.finding(
          s,
          first,
          `${ordinal(run.count)} sentence in a row to open with "${first.text}".`,
          'Vary how a few of them begin.',
        ),
      ];
    });
  },
};

const ORDINALS = ['', 'First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth', 'Ninth', 'Tenth'];

function ordinal(n: number): string {
  if (n < ORDINALS.length) return ORDINALS[n];
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return `${n}${suffix}`;
}
