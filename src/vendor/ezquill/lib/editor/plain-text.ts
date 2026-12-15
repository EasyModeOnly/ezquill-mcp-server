import type { Editor } from '@tiptap/react';
import { AI_TEXT_MARK } from './ai-text';

/**
 * The one derivation of a node's `plain_text`, and the one word count.
 *
 * There were three derivations, and they disagreed (#287). Autosave used
 * `editor.getText()`; the manual save and the accept-a-suggestion path used
 * `editor.state.doc.textContent`, which inserts NOTHING between blocks — so the
 * last word of one paragraph and the first of the next arrived fused into one.
 *
 * That is not cosmetic. The server counts words by splitting this exact string
 * on whitespace (`countWords`, api/internal/core/nodes/service.go), so the same
 * document saved a different `word_count` depending on which path wrote it, and
 * the project total — `sum(n.word_count)` — inherited the error. `plain_text` is
 * also what the embedding worker chunks and what a Find result quotes back to
 * the writer as their own prose, so a fused pair of words is a sentence they
 * never wrote, shown to them in their own voice.
 *
 * **It happened again inside a block (#285).** A block is one top-level node,
 * and its text was taken by concatenating every text leaf beneath it. That is
 * right for a plain paragraph and wrong for everything else a writer can make
 * with the editor's own keys: a line break (shift-enter) has no text leaf, so
 * "She waited⏎at the gate" was stored as "She waitedat the gate", and a list or
 * blockquote holding several paragraphs fused each into the next. The writer
 * sees five words; the server stored four. `plainTextOfJson` is now the one
 * walk — `plainTextOf` is it applied to the editor's JSON — and the server's
 * restore path walks a document the same way (`plainTextOfNode`,
 * api/internal/core/versions/repository_postgres.go).
 *
 * **Why not Tiptap's own `getText`.** It agrees on WORDS, which the fixture test
 * checks, but not on the string: it puts a separator before every block node,
 * containers included, so a two-item list reads "\n\n\n\nrope\n\n\n\nlantern".
 * That string is stored, chunked for search and quoted back in Find results, so
 * the separator goes between TEXTBLOCKS only — one blank line, wherever they
 * sit.
 *
 * **The separator is a blank line, and it is not the same one comment anchors
 * use.** These are two different jobs. Stored prose keeps its block boundaries
 * because it gets chunked, searched and quoted. `comment-anchor.ts` and
 * `readSelection` compare a captured RANGE against the same range read back
 * later, so what matters there is only that both sides agree — they use a single
 * space, and must keep agreeing with each other rather than with this.
 *
 * Both halves are pinned against the API by a fixture both test suites read:
 * api/internal/core/versions/testdata/plain-text.json. Change the rule there,
 * on both sides, or not at all.
 */
const BLOCK_SEPARATOR = '\n\n';

/**
 * Exactly the characters Go's `unicode.IsSpace` accepts, which is what
 * `strings.Fields` splits on.
 *
 * Not JavaScript's `\s`. The two sets differ in two places, both invisible:
 * `\s` includes U+FEFF (the zero-width no-break space, which pasted text
 * carries surprisingly often) and leaves out U+0085 (NEL), and Go is the other
 * way round. A word count allowed to differ from the server's on those is a
 * number that changes when the writer reloads.
 */
const SPACE = '\\t\\n\\v\\f\\r \\u0085\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000';
const SPACE_RUN = new RegExp(`[${SPACE}]+`);
const SPACE_AT_EDGES = new RegExp(`^[${SPACE}]+|[${SPACE}]+$`, 'g');

/** The document as prose, for storing in `plain_text`. */
export function plainTextOf(editor: Editor): string {
  return plainTextOfJson(editor.getJSON());
}

/** The parts of Tiptap's JSON this reads. */
export interface ProseJSON {
  type?: string;
  text?: string;
  content?: ProseJSON[];
}

/**
 * What an inline node without a text leaf contributes. `hardBreak` renders as
 * a newline in `getText`, so it does here. An inline node not listed would
 * contribute nothing — which is also what `getText` does for one with no
 * `renderText` — so add a node here when the editor gains one that does.
 */
const INLINE_LEAF_TEXT: Readonly<Record<string, string>> = { hardBreak: '\n' };

/**
 * Textblocks that may be stored with no `content` key at all when empty.
 *
 * The last three are a script's speech lines (epic #65): an empty dialogue line
 * still separates its neighbours, exactly as an empty paragraph does. The Go
 * copy (`textblockTypes` in api/internal/core/versions) must list the same.
 */
const TEXTBLOCK_TYPES = new Set(['paragraph', 'heading', 'codeBlock', 'cue', 'parenthetical', 'dialogue']);

function isInline(node: ProseJSON): boolean {
  return typeof node.text === 'string' || (node.type ?? '') in INLINE_LEAF_TEXT;
}

function inlineText(node: ProseJSON): string {
  return typeof node.text === 'string' ? node.text : INLINE_LEAF_TEXT[node.type ?? ''] ?? '';
}

function collectTextblocks(node: ProseJSON, out: string[]): void {
  if (isInline(node)) {
    out.push(inlineText(node));
    return;
  }
  const children = Array.isArray(node.content) ? node.content : [];
  if (children.length === 0) {
    // An empty paragraph still separates, exactly as it does in getText. A
    // leaf block (a horizontal rule) has no text and separates nothing.
    if (TEXTBLOCK_TYPES.has(node.type ?? '')) out.push('');
    return;
  }
  if (children.every(isInline)) {
    out.push(children.map(inlineText).join(''));
    return;
  }
  for (const child of children) collectTextblocks(child, out);
}

/**
 * The prose of any Tiptap JSON — a whole document, or one block of one: text
 * leaves concatenated within a textblock, a line break as a newline, and a
 * blank line between textblocks at any depth. Works with no editor mounted: a
 * block taken from `getJSON()`, a document loaded but not mounted, a
 * server-side render.
 */
export function plainTextOfJson(node: ProseJSON | null | undefined): string {
  if (!node || typeof node !== 'object') return '';
  const textblocks: string[] = [];
  collectTextblocks(node, textblocks);
  return textblocks.join(BLOCK_SEPARATOR);
}

/** `strings.TrimSpace`: trims exactly what the API would. */
export function trimSpace(text: string): string {
  return text.replace(SPACE_AT_EDGES, '');
}

/**
 * Words in a stretch of plain text, counted the way the API counts them —
 * `strings.Fields`: runs of `unicode.IsSpace`, empties dropped. Every client
 * word count goes through this. Any client count that is allowed to differ
 * from the server's shows the writer a number that changes when they reload.
 */
export function countWordsIn(text: string | null | undefined): number {
  if (!text) return 0;
  return text.split(SPACE_RUN).filter((word) => word.length > 0).length;
}

/** The parts of Tiptap's JSON the character counts read. */
export interface MarkedProseJSON extends ProseJSON {
  marks?: { type?: string }[];
  content?: MarkedProseJSON[];
}

/**
 * Characters in a document, and how many of them are under an `aiText` mark.
 *
 * A character is a code point in a `text` leaf: separators are not characters
 * (a line break has no text leaf, and the blank line `plainTextOfJson` puts
 * between textblocks is not in the document), so a paragraph AI wrote whole
 * reads 100% whatever its line breaks. Code points, not `length`'s UTF-16
 * units, because Postgres's `char_length` counts code points.
 *
 * The API derives the same two numbers in SQL (`tiptap_text_chars` and
 * `tiptap_ai_chars`, migration 000069), which generate `nodes.text_chars` and
 * `nodes.ai_chars`. Both are pinned by api/internal/core/nodes/testdata/char-counts.json.
 */
export function charCountsOfJson(node: MarkedProseJSON | null | undefined): { chars: number; aiChars: number } {
  const counts = { chars: 0, aiChars: 0 };
  const walk = (n: MarkedProseJSON) => {
    if (!n || typeof n !== 'object') return;
    if (n.type === 'text' && typeof n.text === 'string') {
      const length = Array.from(n.text).length;
      counts.chars += length;
      if (Array.isArray(n.marks) && n.marks.some((mark) => mark?.type === AI_TEXT_MARK)) counts.aiChars += length;
    }
    if (Array.isArray(n.content)) n.content.forEach(walk);
  };
  if (node) walk(node);
  return counts;
}
