/**
 * your-phrases (DEC:339): the writer's own list of phrases to avoid, kept on
 * the project ("My phrases" in the Style settings), each with an optional
 * note that is shown as the suggestion.
 *
 * Whole words, any case: "just" flags "Just" and "just," but not "justice",
 * and a phrase matches word by word with only spaces between, as every other
 * phrase rule does (../match.ts). A phrase is reduced to its words first, so
 * "at the end of the day," and "At the end of the day" are the same entry.
 *
 * At most MAX_YOUR_PHRASES are used, so a pasted dictionary cannot slow the
 * check; the settings screen enforces the same cap when saving. The matcher
 * is built once per list (the options object a project holds), not per block.
 */
import { PhraseList } from '../match';
import type { StylePhrase, StyleRule } from '../types';

export const MAX_YOUR_PHRASES = 200;

const WORDS = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu;

/** A phrase's words, lower-cased and apostrophe-folded, space-joined. */
export function phraseKey(phrase: string): string {
  return (phrase.match(WORDS) ?? []).join(' ').toLowerCase().replace(/’/g, "'");
}

interface Compiled {
  list: PhraseList;
  notes: Map<string, string | undefined>;
}

const cache = new WeakMap<readonly StylePhrase[], Compiled | null>();

function compile(phrases: readonly StylePhrase[]): Compiled | null {
  let compiled = cache.get(phrases);
  if (compiled !== undefined) return compiled;
  const notes = new Map<string, string | undefined>();
  for (const { phrase, note } of phrases.slice(0, MAX_YOUR_PHRASES)) {
    const key = phraseKey(phrase);
    if (key === '' || notes.has(key)) continue;
    notes.set(key, note?.trim() || undefined);
  }
  compiled = notes.size === 0 ? null : { list: new PhraseList([...notes.keys()]), notes };
  cache.set(phrases, compiled);
  return compiled;
}

export const yourPhrases: StyleRule = {
  id: 'your-phrases',
  label: 'Your phrases',
  check(sentences, ctx) {
    const phrases = ctx.options.yourPhrases;
    if (!phrases || phrases.length === 0) return [];
    const compiled = compile(phrases);
    if (!compiled) return [];
    return sentences.flatMap((s) =>
      compiled.list.everywhere(s).map((span) => {
        const text = ctx.text.slice(span.start, span.end);
        const note = compiled.notes.get(phraseKey(text));
        return ctx.finding(s, span, `"${text}" is on your phrases list.`, note);
      }),
    );
  },
};
