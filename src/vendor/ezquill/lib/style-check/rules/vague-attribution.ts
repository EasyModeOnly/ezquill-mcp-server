/**
 * vague-attribution (E:96): a sentence that opens by crediting nobody in
 * particular ("They say…", "Studies show…"). The reader cannot weigh a claim
 * whose source is "people".
 *
 * Opening only, present tense only: "They said nothing." is a particular
 * "they" doing something, not an appeal to anonymous authority. The phrase
 * list is ours.
 */
import { PhraseList } from '../match';
import type { StyleRule } from '../types';

const PHRASES = [
  'they say', 'they claim', 'they tell us', 'people say', 'people believe', 'people think',
  'some say', 'some people say', 'some people believe', 'some people think', 'some would say',
  'many say', 'many people say', 'many people believe', 'many believe', 'most people believe',
  'everyone knows', 'everybody knows', 'everyone says', 'everybody says', 'it is said', "it's said",
  'it is believed', "it's believed", 'it is widely believed', 'it has been said', 'experts say',
  'experts agree', 'scientists say', 'studies show', 'studies have shown', 'research shows',
  'research has shown', 'rumor has it', 'rumour has it', 'word has it', 'legend has it',
  'common wisdom says', 'conventional wisdom says',
];

const OPENING = new PhraseList(PHRASES);

export const vagueAttribution: StyleRule = {
  id: 'vague-attribution',
  label: 'Vague attribution',
  check(sentences, ctx) {
    return sentences.flatMap((s) => {
      const hit = OPENING.opening(s);
      return hit
        ? [ctx.finding(s, hit, `"${ctx.text.slice(hit.start, hit.end)}" credits nobody in particular.`, 'Name who says so, or state it yourself.')]
        : [];
    });
  },
};
