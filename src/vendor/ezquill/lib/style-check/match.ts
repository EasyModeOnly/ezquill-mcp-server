/**
 * Phrase matching shared by the rules (E:96, T:1162), returning block offsets.
 *
 * Two tools, for two kinds of rule:
 *
 * - `PhraseList` matches fixed phrases WORD BY WORD against a sentence's
 *   words, indexed by first word. Most rules are lists of phrases, and a
 *   regex alternation of forty phrases tried at every character of every
 *   sentence was most of the engine's time (T:1162's 5 ms budget); a word
 *   lookup is one map read per word. Words are lower-cased with curly
 *   apostrophes folded (./sentences.ts), so a phrase written "it's" matches
 *   "It’s", and consecutive phrase words must be separated by whitespace only:
 *   "As, we all know" is not "as we all know".
 * - `matchOpening` / `matchEverywhere` run a regex for the rules a list cannot
 *   express. They match `sentence.folded` (apostrophes folded, one character
 *   for one, so offsets are unchanged); the opening is the sentence after any
 *   leading quote marks, brackets or dashes.
 */
import type { Sentence, Span } from './types';

/** Fixed phrases, matched against a sentence's words. */
export class PhraseList {
  private readonly byFirst = new Map<string, string[][]>();

  constructor(phrases: readonly string[]) {
    for (const phrase of phrases) {
      const words = phrase.toLowerCase().replace(/’/g, "'").split(/\s+/);
      const list = this.byFirst.get(words[0]) ?? [];
      list.push(words);
      this.byFirst.set(words[0], list);
    }
    // Longest first, so "some people say" wins over "some say"'s neighbours.
    for (const list of this.byFirst.values()) list.sort((a, b) => b.length - a.length);
  }

  /** The phrase starting at word `i`, as a span, or null. */
  at(sentence: Sentence, i: number): Span | null {
    const candidates = this.byFirst.get(sentence.words[i].lower);
    if (!candidates) return null;
    for (const words of candidates) {
      if (matchesAt(sentence, i, words)) return { start: sentence.words[i].start, end: sentence.words[i + words.length - 1].end };
    }
    return null;
  }

  /** A phrase at the sentence's opening. */
  opening(sentence: Sentence): Span | null {
    return sentence.words.length > 0 ? this.at(sentence, 0) : null;
  }

  /** Every phrase in the sentence, left to right, not overlapping. */
  everywhere(sentence: Sentence): Span[] {
    const out: Span[] = [];
    for (let i = 0; i < sentence.words.length; i++) {
      const hit = this.at(sentence, i);
      if (!hit) continue;
      out.push(hit);
      while (i + 1 < sentence.words.length && sentence.words[i + 1].start < hit.end) i++;
    }
    return out;
  }
}

function matchesAt(sentence: Sentence, i: number, words: readonly string[]): boolean {
  const ws = sentence.words;
  if (i + words.length > ws.length) return false;
  for (let k = 1; k < words.length; k++) {
    const prev = ws[i + k - 1];
    const cur = ws[i + k];
    if (cur.lower !== words[k]) return false;
    if (!onlySpace(sentence.text, prev.end - sentence.start, cur.start - sentence.start)) return false;
  }
  return true;
}

function onlySpace(text: string, from: number, to: number): boolean {
  if (to <= from) return false;
  for (let i = from; i < to; i++) {
    const c = text.charCodeAt(i);
    if (c !== 32 && c !== 9 && c !== 160 && c !== 10 && c !== 13) return false;
  }
  return true;
}

/** Offset (within the sentence) of its first word. */
export const openingIndex = (sentence: Sentence) => (sentence.words.length > 0 ? sentence.words[0].start - sentence.start : 0);

/**
 * Match `pattern` (which should start with `^`) at the sentence's opening.
 * Returns the matched span in block offsets.
 */
export function matchOpening(sentence: Sentence, pattern: RegExp): Span | null {
  const lead = openingIndex(sentence);
  const m = pattern.exec(sentence.folded.slice(lead));
  if (!m) return null;
  const start = sentence.start + lead + m.index;
  return { start, end: start + m[0].length };
}

/** Every match of `pattern` (which must carry the `g` flag) in the sentence. */
export function matchEverywhere(sentence: Sentence, pattern: RegExp): Span[] {
  const out: Span[] = [];
  for (const m of sentence.folded.matchAll(pattern)) {
    const start = sentence.start + (m.index ?? 0);
    out.push({ start, end: start + m[0].length });
  }
  return out;
}
