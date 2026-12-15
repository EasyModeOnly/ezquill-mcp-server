/**
 * A block row's Tiptap JSON as the style check reads it (DEC:336).
 *
 * The text is `plainTextOfJson`'s, the one derivation the rest of the app
 * stores and counts, so a finding's offsets are offsets into the same string
 * the editor maps back onto the document.
 *
 * A script's speech is NOT quoted text. Since epic #65 a screenplay stores a
 * character's speech as one `speech` block holding `cue`, `parenthetical` and
 * `dialogue` lines (lib/editor/screenplay.ts), so the lines are speech by the
 * node type they are stored as. This marks each line's span with its type;
 * the engine never checks a cue or a parenthetical, and skips a dialogue line
 * with the rest of the speech when `skipDialogue` is on.
 */
import { plainTextOfJson, type ProseJSON } from '@/lib/editor/plain-text';
import { SPEECH, SPEECH_LINE_TYPES } from '@/lib/editor/screenplay';
import type { SpeechLine, SpeechSpan, StyleBlock } from './types';

/** Must match plain-text.ts's separator between textblocks. */
const SEPARATOR = '\n\n';

const isSpeechLine = (type: string | undefined): type is SpeechLine =>
  (SPEECH_LINE_TYPES as readonly string[]).includes(type ?? '');

/** The block's one top-level node: a block document's first child, or the node itself. */
function topNode(json: ProseJSON): ProseJSON | undefined {
  return json.type === 'doc' ? json.content?.[0] : json;
}

/** One block for the engine, from its id and Tiptap JSON (a doc or its node). */
export function styleBlockOf(id: string, json: ProseJSON | null | undefined): StyleBlock {
  const text = plainTextOfJson(json);
  const top = json ? topNode(json) : undefined;
  if (top?.type !== SPEECH || !Array.isArray(top.content)) return { id, text };

  const speech: SpeechSpan[] = [];
  let offset = 0;
  for (const line of top.content) {
    const lineText = plainTextOfJson(line);
    if (isSpeechLine(line.type)) speech.push({ start: offset, end: offset + lineText.length, line: line.type });
    offset += lineText.length + SEPARATOR.length;
  }
  // The walk above assumes every line is one textblock, which is all a speech
  // holds. If that ever changes, mark the whole block as dialogue rather than
  // misplace the spans: skipping too much is the safer mistake for speech.
  if (offset - SEPARATOR.length !== text.length) {
    return { id, text, speech: [{ start: 0, end: text.length, line: 'dialogue' }] };
  }
  return { id, text, speech };
}
