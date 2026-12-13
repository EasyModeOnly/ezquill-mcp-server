/**
 * Paragraph numbers: "¶4" meaning the same paragraph to the writer, who sees it
 * numbered in ezQuill, and to an agent, which reads it from read_scene.
 *
 * # The contract (ezquill T:1264 / T:1265)
 *
 * Within a SECTION — a node whose prose lives in blocks — the paragraphs are
 * its live (not soft-deleted) child nodes with `nodeType: 'block'`, sorted by
 * `order`. Paragraph N is the Nth of them, counted from 1.
 *
 *   - A planned-but-unwritten block COUNTS: the writer sees it as a dashed
 *     line in the same run of paragraphs.
 *   - Frames, panels, shots and structural children (a chapter's scenes) NEVER
 *     count: they are not blocks.
 *   - In a script each block — a dialogue line, an action line — counts.
 *   - Numbering restarts in every section. The full address is the section's
 *     ordinal or title plus ¶N.
 *   - Derived at read time and never stored, so inserting a paragraph
 *     renumbers every one after it. A number is only good until the next
 *     change, which is why the server instructions tell an agent to re-read.
 *
 * The web app applies the same rule in `lib/editor/paragraph-numbers.ts`
 * (ezquill repo). The two share the RULE, not code: if one changes, change the
 * other, or "¶4" in a chat answer is a different paragraph from the ¶4 on the
 * writer's screen — which looks exactly like being right.
 */
import { ToolError, Code } from './errors.js';
import { byOrder, isBlock } from './nodes.js';

/**
 * A section's numbered paragraphs, in number order: its live blocks by `order`,
 * ties broken by id. The tie-break matches the API's `ORDER BY "order", id`
 * and the app's helper; without it two blocks sharing an order could number
 * one way here and the other way on the writer's screen.
 */
export function numberedBlocks(children) {
  return (children ?? [])
    .filter((c) => isBlock(c) && !c.deletedAt)
    .sort((a, b) => byOrder(a, b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * The paragraphs as read_scene reports them. `text` is empty for a planned
 * paragraph (or one listed without its body); `plan` is its outline line.
 */
export function paragraphsOf(children) {
  return numberedBlocks(children).map((b, i) => {
    const plan = typeof b.metadata?.plan === 'string' && b.metadata.plan.trim() ? b.metadata.plan : undefined;
    return {
      number: i + 1,
      id: b.id,
      text: b.content?.plainText?.trim() ?? '',
      ...(plan ? { plan } : {}),
      written: Boolean(b.hasProse),
    };
  });
}

/**
 * Paragraph `number` of a section, from its children (or its blocks).
 *
 * An out-of-range number is refused with the section's real count, because
 * the likeliest cause is a number read before the section changed — and the
 * fix is to read it again, not to guess the nearest one.
 */
export function paragraphAt(children, number) {
  const blocks = numberedBlocks(children);
  if (!Number.isInteger(number) || number < 1) {
    throw new ToolError(
      Code.REQUEST_FAILED,
      `"${number}" is not a paragraph number. Paragraphs are numbered from 1, as read_scene lists them.`
    );
  }
  if (number > blocks.length) {
    throw new ToolError(
      Code.NOT_FOUND,
      blocks.length === 0
        ? `There is no paragraph ${number}: this scene has no paragraphs. Call read_scene again to see what it holds.`
        : `There is no paragraph ${number}: this scene has ${blocks.length} ` +
            `paragraph${blocks.length === 1 ? '' : 's'}. Numbers shift when paragraphs are ` +
            'added or removed — call read_scene again and use the number it gives.',
      { paragraph: number, paragraphs: blocks.length }
    );
  }
  return blocks[number - 1];
}

/** True when the caller named a paragraph by number. */
export const hasParagraph = (args) => args?.paragraph !== undefined && args?.paragraph !== null;
