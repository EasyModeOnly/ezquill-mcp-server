/**
 * The style check's sentence splitter (E:96, T:1162), with offsets.
 *
 * Modelled on the embeddings chunker's split (`splitSentences` in
 * api/internal/core/embeddings/chunk.go): a boundary is terminal punctuation
 * followed by whitespace, unless the word before the period is an
 * abbreviation or an initial. It has to go further than the chunker, which
 * only uses a sentence as a packing HINT and re-packs any mistake away. Here a
 * sentence is what a rule judges ("does it OPEN with…"), so a wrong boundary
 * is a wrong finding. What this adds:
 *
 * - OFFSETS: each sentence carries `[start, end)` in the block's plain text,
 *   so a finding can be underlined where it is.
 * - CLOSING QUOTES travel with the sentence they end: `"Go." She left.` is two
 *   sentences, the first ending after the quote mark.
 * - A DIALOGUE TAG does not start a sentence: `"Ready?" she asked.` is one,
 *   because the word after the closing quote is lower case.
 * - ELLIPSES: `…` or `...` followed by a lower-case word trails off inside a
 *   sentence; followed by a capital it ends one.
 * - EM DASHES never end a sentence mid-line ("She ran — fast."), but an
 *   interrupted speech does: `"Wait—" He stopped.` is two.
 * - A LINE BREAK always ends one. Plain text of a block may hold hard breaks
 *   (verse, an address), and no sentence spans them.
 *
 * Abbreviations come in three kinds, because they fail differently:
 * a title ("Mr.") is always followed by a name and never ends a sentence; a
 * Latin or reference one ("e.g.", "No. 5") almost never does; and one that
 * sometimes closes a sentence ("U.S.", "etc.", "p.m.") ends one only when the
 * next word is capitalised. That last guess is wrong for "the U.S. Navy",
 * which splits; a rule misreading one sentence is a smaller cost than every
 * "etc." swallowing the sentence after it.
 */
import { findQuotedSpans, inSpans } from './quotes';
import type { Sentence, Span, Word } from './types';

/** Never end a sentence: always followed by a name. Written for this module. */
const TITLES = new Set([
  'mr', 'mrs', 'ms', 'mx', 'dr', 'prof', 'st', 'mt', 'sr', 'jr', 'rev', 'fr',
  'gen', 'col', 'capt', 'cpt', 'lt', 'sgt', 'cmdr', 'gov', 'sen', 'rep', 'hon',
]);

/** Almost never end a sentence: what follows continues it. */
const MID_SENTENCE = new Set(['e.g', 'i.e', 'cf', 'vs', 'viz', 'approx', 'fig', 'figs', 'vol', 'pp', 'ch', 'eq']);

/** Can end a sentence; do so only when the next word is capitalised. */
const MAY_END = new Set([
  'etc', 'u.s', 'u.k', 'u.n', 'e.u', 'a.m', 'p.m', 'inc', 'ltd', 'co', 'corp', 'no', 'dept', 'univ', 'b.c', 'a.d',
]);

const TERMINAL = new Set(['.', '!', '?', '…']);
// '“' closes a German „quote“, after the terminal mark like any other.
const CLOSERS = new Set(['"', '”', '“', '’', "'", ')', ']', '»']);
const WORD_CHAR = /[\p{L}\p{N}]/u;
const LETTER = /\p{L}/u;

const isSpace = (ch: string | undefined) => ch === ' ' || ch === '\t' || ch === ' ' || ch === '\r';
const isBreak = (ch: string | undefined) => ch === '\n' || ch === ' ' || ch === ' ';
const isLower = (ch: string | undefined) => ch !== undefined && ch !== ch.toUpperCase() && ch === ch.toLowerCase();
const isUpper = (ch: string | undefined) => ch !== undefined && ch !== ch.toLowerCase() && ch === ch.toUpperCase();

/** The letters-and-dots word ending at `end` (exclusive), lower-cased. */
function wordBefore(text: string, end: number): string {
  let i = end;
  while (i > 0 && (LETTER.test(text[i - 1]) || text[i - 1] === '.')) i--;
  return text.slice(i, end).toLowerCase().replace(/^\.+/, '');
}

/** Whether a lone period at `dot` belongs to an abbreviation, given what follows. */
function isAbbreviation(text: string, dot: number, next: string | undefined): boolean {
  const word = wordBefore(text, dot);
  if (word === '') return false;
  if (word.length === 1) return true; // an initial: "J. R. R. Tolkien"
  if (TITLES.has(word) || MID_SENTENCE.has(word)) return true;
  if (MAY_END.has(word)) return !isUpper(next);
  return false;
}

/** The index of the first non-space character at or after `i` on this line. */
function skipSpaces(text: string, i: number): number {
  while (i < text.length && isSpace(text[i])) i++;
  return i;
}

/**
 * Where sentences END: each is an exclusive offset just past a sentence's last
 * character (its terminal punctuation and any closing marks).
 */
function boundaries(text: string): number[] {
  const ends: number[] = [];
  const n = text.length;
  for (let i = 0; i < n; i++) {
    // Fast path: an ASCII letter, digit, space or comma never ends a sentence.
    const code = text.charCodeAt(i);
    if ((code >= 97 && code <= 122) || (code >= 65 && code <= 90) || (code >= 48 && code <= 57) || code === 32 || code === 44) continue;
    const c = text[i];
    if (isBreak(c)) {
      ends.push(i);
      continue;
    }

    const dash = c === '—' ? 1 : c === '-' && text[i + 1] === '-' ? 2 : 0;
    if (dash) {
      // Only an interrupted speech ends at a dash: dash, closing mark, then a
      // capital. "She ran — fast." stays whole.
      let k = i + dash;
      while (k < n && CLOSERS.has(text[k])) k++;
      if (k > i + dash && isSpace(text[k]) && isUpper(text[skipSpaces(text, k)])) {
        ends.push(k);
        i = k - 1;
      } else {
        i += dash - 1;
      }
      continue;
    }

    if (!TERMINAL.has(c)) continue;
    let j = i;
    while (j < n && TERMINAL.has(text[j])) j++;
    let k = j;
    while (k < n && CLOSERS.has(text[k])) k++;
    const run = text.slice(i, j);
    const closed = k > j;
    // A boundary needs whitespace (or the end) after it: keeps "3.14",
    // "e.g.," and "U.S.-based" whole.
    if (k < n && !isSpace(text[k]) && !isBreak(text[k])) {
      i = j - 1;
      continue;
    }
    const next = text[skipSpaces(text, k)];
    const ellipsis = run.includes('…') || run.startsWith('...');
    let isEnd = true;
    if (next !== undefined && !isBreak(next)) {
      if (ellipsis && isLower(next)) isEnd = false; // trails off, carries on
      else if (closed && isLower(next)) isEnd = false; // a dialogue tag: "Ready?" she asked.
      else if (run === '.' && !closed && isAbbreviation(text, i, next)) isEnd = false;
    }
    if (isEnd) ends.push(k);
    i = k - 1;
  }
  return ends;
}

/**
 * Letters and digits, by code unit. ASCII is decided by range, since it is
 * nearly all of an English manuscript and a Unicode regex per character was
 * the splitter's largest cost; anything else asks the regex, and a surrogate
 * half counts as a letter so an astral character stays inside its word.
 */
function isWordCode(text: string, i: number): boolean {
  const c = text.charCodeAt(i);
  if (c < 128) return (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
  if (c >= 0xd800 && c <= 0xdfff) return true;
  return WORD_CHAR.test(text[i]);
}

/**
 * The words in `[start, end)`: runs of letters and digits, joined across a
 * single apostrophe or hyphen ("don’t", "well-known").
 */
function wordsOf(text: string, start: number, end: number): Word[] {
  const words: Word[] = [];
  let i = start;
  while (i < end) {
    if (!isWordCode(text, i)) {
      i++;
      continue;
    }
    const s = i;
    for (;;) {
      while (i < end && isWordCode(text, i)) i++;
      const c = text[i];
      if (i + 1 < end && (c === "'" || c === '’' || c === '-') && isWordCode(text, i + 1)) i++;
      else break;
    }
    const word = text.slice(s, i);
    let lower = word.toLowerCase();
    if (lower.includes('’')) lower = lower.replace(/’/g, "'");
    words.push({ start: s, end: i, text: word, lower });
  }
  return words;
}

/**
 * Split a block's plain text into sentences. Whitespace-only stretches yield
 * nothing. `quoted` (optional) is the block's quoted spans, when the caller
 * has already found them.
 */
export function splitSentences(text: string, quoted: readonly Span[] = findQuotedSpans(text)): Sentence[] {
  const out: Sentence[] = [];
  let from = 0;
  const push = (to: number) => {
    let s = from;
    let e = to;
    while (s < e && /\s/.test(text[s])) s++;
    while (e > s && /\s/.test(text[e - 1])) e--;
    if (e > s) {
      const words = wordsOf(text, s, e);
      out.push({
        start: s,
        end: e,
        text: text.slice(s, e),
        folded: text.slice(s, e).replace(/[’‘]/g, "'"),
        words,
        quoted: words.length > 0 && inSpans(quoted, words[0].start),
      });
    }
  };
  for (const end of boundaries(text)) {
    push(end);
    from = end;
  }
  push(text.length);
  return out;
}
