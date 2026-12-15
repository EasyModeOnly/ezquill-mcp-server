/**
 * Where the speech is: the quoted spans of a block (E:96, T:1162, DEC:336).
 *
 * Dialogue is exempt from the style check by default, because people speak in
 * hedges and "There was…", and a character's voice is not a style error. So
 * the check has to know which characters are inside quotation marks.
 *
 * Two passes, because the two kinds of mark fail differently:
 *
 * 1. DOUBLE quotes of every kind: straight ("…"), curly (“…”), German („…“
 *    or „…”) and guillemets («…»). They are never apostrophes, so a straight
 *    one toggles and the others open and close. Each opener has its own
 *    closers, so a mark that cannot close what is open is nested speech and
 *    is passed over: « Il a dit “oui” » is one span. One left OPEN runs to the
 *    end of the block: that is how a speech that continues into the next
 *    paragraph is typeset (the paragraph opens a quote and does not close it,
 *    and the next paragraph opens one again, which is its own span here).
 * 2. SINGLE quotes (' ‘ ’), outside the double spans, and only when asked
 *    for: a project switch for British-style dialogue (DEC:336). These are
 *    also apostrophes ("don’t", "the dogs’"), so a mark opens only at the
 *    start of a word and closes only at the end of one, and a mark between two
 *    letters is an apostrophe. One left open is DISCARDED, not run to the end:
 *    an unmatched single mark is far likelier to be an elided "’tis" than a
 *    speech, and running it out would exempt the rest of the paragraph.
 *
 * Nesting needs nothing extra: a single-quoted phrase inside a double-quoted
 * speech is inside the double span already ("She said 'no' and left" is all
 * speech whether or not single quotes count), and British-style ‘…“…”…’
 * yields two overlapping spans that are merged.
 */
import type { Span } from './types';

const WORD_CHAR = /[\p{L}\p{N}]/u;
const isWordChar = (ch: string | undefined) => ch !== undefined && WORD_CHAR.test(ch);
const isSpace = (ch: string | undefined) => ch === undefined || /\s/.test(ch);

/** What may close a span each double opener began. */
const DOUBLE_CLOSERS: Readonly<Record<string, string>> = {
  '"': '"”',
  '“': '”"',
  '„': '“”"',
  '«': '»',
};

function doubleSpans(text: string): Span[] {
  const spans: Span[] = [];
  let open = -1;
  let closers = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c !== '"' && c !== '“' && c !== '”' && c !== '„' && c !== '«' && c !== '»') continue;
    if (open < 0) {
      // A stray closing mark with nothing open is noise, not a speech.
      const may = DOUBLE_CLOSERS[c];
      if (may !== undefined) {
        open = i;
        closers = may;
      }
    } else if (closers.includes(c)) {
      spans.push({ start: open, end: i + 1 });
      open = -1;
    }
  }
  if (open >= 0) spans.push({ start: open, end: text.length });
  return spans;
}

function singleSpans(text: string, skip: readonly Span[]): Span[] {
  const spans: Span[] = [];
  let open = -1;
  let s = 0;
  for (let i = 0; i < text.length; i++) {
    while (s < skip.length && skip[s].end <= i) s++;
    if (s < skip.length && skip[s].start <= i) {
      i = skip[s].end - 1;
      continue;
    }
    const c = text[i];
    if (c !== "'" && c !== '‘' && c !== '’') continue;
    const prev = text[i - 1];
    const next = text[i + 1];
    if (isWordChar(prev) && isWordChar(next)) continue; // an apostrophe
    const opensWord = !isWordChar(prev) && !isSpace(next);
    if (open < 0) {
      if (c !== '’' && opensWord) open = i;
      continue;
    }
    if (c !== '‘' && !isSpace(prev) && !isWordChar(next)) {
      spans.push({ start: open, end: i + 1 });
      open = -1;
    }
  }
  return spans;
}

function merge(spans: Span[]): Span[] {
  const sorted = [...spans].sort((a, b) => a.start - b.start);
  const out: Span[] = [];
  for (const span of sorted) {
    const last = out[out.length - 1];
    if (last && span.start <= last.end) last.end = Math.max(last.end, span.end);
    else out.push({ ...span });
  }
  return out;
}

/**
 * The quoted spans of `text`, sorted and non-overlapping, marks included.
 * `singleQuotes` defaults to true here, where the question is only "where are
 * the quotes"; the engine passes the project's switch (`skipSingleQuotes`,
 * off by default).
 */
export function findQuotedSpans(text: string, { singleQuotes = true }: { singleQuotes?: boolean } = {}): Span[] {
  const doubles = doubleSpans(text);
  return singleQuotes ? merge([...doubles, ...singleSpans(text, doubles)]) : doubles;
}

/** `a` and `b` (each sorted, non-overlapping) as one such list. */
export function mergeSpans(a: readonly Span[], b: readonly Span[]): Span[] {
  if (b.length === 0) return [...a];
  if (a.length === 0) return [...b];
  return merge([...a, ...b]);
}

/** Whether `offset` lies inside one of `spans` (sorted, non-overlapping). */
export function inSpans(spans: readonly Span[], offset: number): boolean {
  let lo = 0;
  let hi = spans.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (offset < spans[mid].start) hi = mid - 1;
    else if (offset >= spans[mid].end) lo = mid + 1;
    else return true;
  }
  return false;
}
