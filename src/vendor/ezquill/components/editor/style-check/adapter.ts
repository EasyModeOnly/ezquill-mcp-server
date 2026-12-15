/**
 * The ONE seam between the writing screen and the style-check engine
 * (E:96, T:1164/T:1165). Nothing else in the app imports `@/lib/style-check`;
 * every engine call goes through here, so a change to the engine's entry
 * points is fixed in this file and nowhere else.
 *
 * The engine calls made, exactly:
 *   - `resolveStyleOptions(type, overrides)`: the type's decided defaults
 *     (DEC:333) with the project's switches on top: `enabled` per rule,
 *     `skipDialogue`, `skipSingleQuotes` (DEC:336), `yourPhrases` (DEC:339);
 *   - `checkSection(blocks, options, { dictionary })`: ONE section's blocks in
 *     order, so a run of openers counts across paragraphs and resets at the
 *     next section (DEC:335);
 *   - `styleBlockOf(id, json)`: a block as the engine reads it (its plain
 *     text, and a script's speech lines by node type), from the editor
 *     (StyleCheckExtension);
 *   - `splitSentences(text)`: the sentence a note sits in, for the tool's
 *     list and the caret rule (D:62 D);
 *   - `loadStyleDictionary()`: the word list (DEC:340), lazily, once the
 *     check is in use (useStyleCheck);
 *   - `BUILT_IN_RULES`, `STYLE_RULES`, `YOUR_PHRASES_RULE`: to list rules.
 */
import {
  BUILT_IN_RULES,
  checkSection,
  loadStyleDictionary,
  resolveStyleOptions,
  splitSentences,
  STYLE_RULES,
  styleBlockOf,
  YOUR_PHRASES_RULE as ENGINE_YOUR_PHRASES_RULE,
  type Finding,
  type StyleBlock,
  type StyleDictionary,
  type StyleWritingType,
} from '@/lib/style-check';
import type { ProseJSON } from '@/lib/editor/plain-text';
import type { StyleSettings } from '@/lib/services/style-check.service';

export type { StyleDictionary };
export { loadStyleDictionary };

/** A block to check, as the engine reads it (plain text, a script's speech spans). */
export type StyleBlockInput = StyleBlock;

/** A block row's Tiptap JSON as the engine reads it. */
export const styleBlockFromJson = (id: string, json: ProseJSON): StyleBlockInput => styleBlockOf(id, json);

/** A finding, placed: which paragraph, and the sentence it sits in. */
export interface StyleNote {
  id: string;
  rule: string;
  blockId: string;
  /** 1-based position of the paragraph in its section (the tool's "¶2"). */
  paragraph: number;
  /** The matched words, block offsets, half-open. */
  start: number;
  end: number;
  /** The matched words themselves. */
  text: string;
  /** The sentence holding them, block offsets. */
  sentenceStart: number;
  sentenceEnd: number;
  sentence: string;
  message: string;
  suggestion?: string;
  /** Stronger verbs from the dictionary, for "Verb + -ly adverb" (DEC:340). */
  alternatives?: string[];
}

/** Checks a section's paragraphs; built once per settings change. */
export type StyleChecker = (blocks: readonly StyleBlockInput[]) => StyleNote[];

export const YOUR_PHRASES_RULE = ENGINE_YOUR_PHRASES_RULE;
export const VERB_ADVERB_RULE = 'weak-verb-adverb';

/**
 * How a person reads each rule (D:62 §5): the name, and an example sentence
 * for settings. The engine's own `label` is the fallback for a rule this
 * table has not caught up with, so a new rule still shows up with a name.
 */
const RULE_COPY: Readonly<Record<string, { name: string; example: string; hint?: string }>> = {
  'dummy-subject': { name: '“There was…”, “It was…”', example: 'There was a lamp in the window.' },
  'opening-adverb': { name: 'Opens with an adverb', example: 'Suddenly, the bell rang.' },
  [VERB_ADVERB_RULE]: {
    name: 'Verb + -ly adverb',
    example: 'She ran quickly.',
    hint: 'Look the verb up in Words for a stronger one.',
  },
  'repeated-opener': { name: 'Same first word', example: 'She… She… She… (three in a row)' },
  'vague-attribution': { name: 'Vague source', example: 'They say…, Some people believe…' },
  hedge: { name: 'Hedge', example: 'I think that…, It seems that…' },
  'filler-preamble': { name: 'Filler opening', example: 'It’s important to note that…, As we all know…' },
  'dictionary-opening': { name: 'Dictionary opening', example: 'The dictionary defines…' },
  [YOUR_PHRASES_RULE]: { name: 'Your phrases', example: 'The words and phrases you list below.' },
};

/** The order rules are listed in settings and the tool (D:62 §5). */
const RULE_ORDER = [
  'dummy-subject',
  'opening-adverb',
  VERB_ADVERB_RULE,
  'repeated-opener',
  'vague-attribution',
  'hedge',
  'filler-preamble',
  'dictionary-opening',
];

export interface StyleRuleInfo {
  id: string;
  name: string;
  example: string;
  hint?: string;
}

/** Every built-in rule, in the order a person reads them. */
export function styleRules(): StyleRuleInfo[] {
  const ids: string[] = [...BUILT_IN_RULES];
  const ordered = [...RULE_ORDER.filter((id) => ids.includes(id)), ...ids.filter((id) => !RULE_ORDER.includes(id))];
  return ordered.map((id) => ({ id, ...ruleCopy(id) }));
}

function ruleCopy(id: string): { name: string; example: string; hint?: string } {
  return RULE_COPY[id] ?? { name: STYLE_RULES.find((rule) => rule.id === id)?.label ?? id, example: '' };
}

/** A rule's name as a person reads it. */
export function ruleName(id: string): string {
  return ruleCopy(id).name;
}

/** The style check's key for a project's type; `compendium` is a story world. */
export function styleTypeOf(writingType: string | undefined): StyleWritingType | undefined {
  if (writingType === 'compendium') return 'story';
  const known: readonly string[] = ['story', 'document', 'script', 'poetry', 'comic', 'campaign'];
  return writingType && known.includes(writingType) ? (writingType as StyleWritingType) : undefined;
}

/** Which rules the type turns on, before the project changes anything (DEC:333). */
export function defaultRulesFor(writingType: string | undefined): Record<string, boolean> {
  const enabled = resolveStyleOptions(styleTypeOf(writingType)).enabled;
  return Object.fromEntries(styleRules().map((rule) => [rule.id, enabled[rule.id] === true]));
}

/** Whether each rule runs for this project: its override, else the type's default. */
export function enabledRules(writingType: string | undefined, settings: StyleSettings): Record<string, boolean> {
  const defaults = defaultRulesFor(writingType);
  const out: Record<string, boolean> = {};
  for (const id of Object.keys(defaults)) out[id] = settings.rules[id] ?? defaults[id];
  out[YOUR_PHRASES_RULE] = settings.phrases.length > 0 && settings.rules[YOUR_PHRASES_RULE] !== false;
  return out;
}

/** Underlines are on unless the project switched them off (D:62 C). */
export const underlinesOn = (settings: StyleSettings): boolean => settings.underlines !== false;
/** Speech is skipped unless the project switched it off (DEC:336). */
export const skipsDialogue = (settings: StyleSettings): boolean => settings.skipDialogue !== false;

function engineOptions(writingType: string | undefined, settings: StyleSettings) {
  return resolveStyleOptions(styleTypeOf(writingType), {
    enabled: enabledRules(writingType, settings),
    skipDialogue: skipsDialogue(settings),
    skipSingleQuotes: settings.singleQuotes,
    yourPhrases: settings.phrases,
  });
}

/**
 * The checker for a project: its type, its settings, and the dictionary word
 * list once it has loaded (without it the engine runs on its heuristic and
 * offers no stronger verbs). Placed notes come back in paragraph order.
 */
export function createStyleChecker(
  writingType: string | undefined,
  settings: StyleSettings,
  dictionary?: StyleDictionary | null
): StyleChecker {
  const options = engineOptions(writingType, settings);
  const anyOn = Object.values(options.enabled).some(Boolean);
  const deps = dictionary ? { dictionary } : {};
  return (blocks) => {
    if (!anyOn || blocks.length === 0) return [];
    const bySection = checkSection(blocks, options, deps);
    const notes: StyleNote[] = [];
    blocks.forEach((block, index) => {
      for (const finding of bySection.get(block.id) ?? []) notes.push(placeNote(finding, block, index + 1));
    });
    return notes;
  };
}

function placeNote(finding: Finding, block: StyleBlockInput, paragraph: number): StyleNote {
  const { text } = block;
  const sentence = splitSentences(text).find((s) => finding.start >= s.start && finding.start < s.end);
  return {
    id: finding.id,
    rule: finding.rule,
    blockId: block.id,
    paragraph,
    start: finding.start,
    end: finding.end,
    text: text.slice(finding.start, finding.end),
    sentenceStart: sentence?.start ?? finding.start,
    sentenceEnd: sentence?.end ?? finding.end,
    sentence: sentence?.text ?? text.slice(finding.start, finding.end),
    message: finding.message,
    ...(finding.suggestion === undefined ? {} : { suggestion: finding.suggestion }),
    ...(finding.alternatives?.length ? { alternatives: [...finding.alternatives] } : {}),
  };
}

/**
 * The word a note offers to look up in Words when the dictionary has no
 * stronger verbs for it (DEC:338: a word opens in Words; nothing is applied).
 * For "Verb + -ly adverb", the verb itself.
 */
export function wordToLookUp(note: Pick<StyleNote, 'rule' | 'text'>): string | undefined {
  if (note.rule !== VERB_ADVERB_RULE) return undefined;
  return note.text.split(/\s+/)[0]?.replace(/[^\p{L}'’-]/gu, '') || undefined;
}

/** Stronger words from the dictionary, each opening in Words. */
export function suggestedWords(note: Pick<StyleNote, 'alternatives'>): string[] {
  return note.alternatives ?? [];
}
