/**
 * check_style: the style check's notes on one section (ezquill E:96, T:1166).
 *
 * The notes are the ones the writer sees in the editor, by construction: the
 * rules and the settings-to-options mapping are ezQuill's own code, copied
 * byte for byte (src/lib/style-check.js says how it runs, and
 * scripts/check-style-copy.mjs keeps it in step). What this file adds is only
 * the reading:
 *
 *   - the section's paragraphs, as read_scene reads them (live blocks by
 *     order), each block's Tiptap document handed to the engine as the editor
 *     hands it, headings left out as the editor leaves them out;
 *   - the project's type and its style-check state
 *     (GET /projects/{id}/style-check): its rule switches, speech setting and
 *     phrases go to the adapter's `createStyleChecker`, exactly as the editor
 *     calls it, and every note whose id is in `dismissed` ("Ignore here") is
 *     left out, as the editor leaves it out;
 *   - paragraph numbers from src/lib/paragraphs.js, so "¶4" here is the ¶4
 *     read_scene and write_draft use.
 *
 * It never changes anything. A note is advice: DEC:338, nothing in the style
 * check is ever applied, and an agent that wants to change words proposes it
 * through write_draft "revise" like any other edit of a person's prose.
 */
import { call, callPaged } from '../lib/api.js';
import { ToolError, Code } from '../lib/errors.js';
import { ordinalOf } from '../lib/nodes.js';
import { numberedBlocks } from '../lib/paragraphs.js';
import { loadStyleCheck } from '../lib/style-check.js';

/** The block's top-level node, as the editor sees it: a block doc's first child. */
const topOf = (doc) => (doc?.type === 'doc' ? doc.content?.[0] : doc);

/** The settings as the adapter reads them; the API sends null for an empty map or list. */
const settingsOf = (state) => {
  const s = state?.settings ?? {};
  return {
    ...s,
    rules: s.rules ?? {},
    singleQuotes: s.singleQuotes === true,
    phrases: Array.isArray(s.phrases) ? s.phrases : [],
  };
};

export const tools = [
  {
    name: 'check_style',
    description:
      'The style check\'s notes on one scene (or a chapter\'s own paragraphs): the ' +
      'same notes the writer sees in ezQuill, with the project\'s settings applied, so ' +
      'rules switched off and notes the writer ignored do not appear, and dialogue is ' +
      'skipped unless the project checks it. Each note gives its paragraph (¶N, as ' +
      'read_scene numbers them), the rule, the words flagged, the sentence, a message, ' +
      'and a suggestion and stronger words where there are any. Notes are NOTES, NOT ' +
      'EDITS: nothing is changed, and a note is advice the writer may reject. Do not ' +
      'treat them as errors to fix wholesale. To change words, propose it with ' +
      'write_draft action "revise", which the writer accepts in ezQuill.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        nodeId: { type: 'string', description: 'The scene, from get_outline or a search result.' },
      },
      required: ['projectId', 'nodeId'],
    },
    annotations: { readOnlyHint: true },

    async handler({ projectId, nodeId }) {
      let style;
      try {
        style = await loadStyleCheck();
      } catch (err) {
        throw new ToolError(Code.REQUEST_FAILED, err.message);
      }
      const [project, node, children, state] = await Promise.all([
        call(`/projects/${projectId}`),
        call(`/projects/${projectId}/nodes/${nodeId}`),
        callPaged(`/projects/${projectId}/nodes`, 'nodes', { parentId: nodeId, limit: 10000 }),
        call(`/projects/${projectId}/style-check`),
      ]);

      const settings = settingsOf(state);
      const dismissed = new Set((state?.dismissed ?? []).map((d) => d.findingId));
      const check = style.adapter.createStyleChecker(project?.writingType, settings, style.dictionary);

      // Every numbered paragraph keeps its number; only what the editor
      // checks is passed (a heading is not prose, a planned block has no text).
      const blocks = numberedBlocks(children);
      const numberOf = new Map(blocks.map((b, i) => [b.id, i + 1]));
      const checked = blocks
        .filter((b) => b.content?.document && topOf(b.content.document)?.type !== 'heading')
        .map((b) => style.adapter.styleBlockFromJson(b.id, b.content.document));

      const all = check(checked);
      const shown = all.filter((n) => !dismissed.has(n.id));
      const rules = style.adapter.enabledRules(project?.writingType, settings);

      return {
        nodeId: node.id,
        title: node.title,
        ordinal: ordinalOf(node),
        notes: shown.map((n) => ({
          paragraph: numberOf.get(n.blockId),
          rule: n.rule,
          ruleName: style.adapter.ruleName(n.rule),
          words: n.text,
          sentence: n.sentence,
          message: n.message,
          ...(n.suggestion ? { suggestion: n.suggestion } : {}),
          ...(n.alternatives?.length ? { strongerWords: n.alternatives } : {}),
          id: n.id,
        })),
        // Said rather than implied, so an empty list is not read as "no
        // weak sentences" when the writer simply switched the rules off.
        ignoredByWriter: all.length - shown.length,
        rulesOff: Object.keys(rules).filter((id) => !rules[id]),
        dialogueChecked: !style.adapter.skipsDialogue(settings),
        ...(blocks.length === 0 ? { empty: 'This node has no paragraphs. Read it with read_scene.' } : {}),
        reminder: 'Notes, not edits. To change words, propose it with write_draft action "revise".',
      };
    },
  },
];
