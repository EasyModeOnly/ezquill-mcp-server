/**
 * The style check's engine (E:96, T:1162): a section's blocks in, findings
 * per block out.
 *
 * Pure: no React, no I/O, no network, and nothing here or in a rule can edit
 * text. The block's words never leave the page, which is the point of doing
 * this with rules instead of a model.
 *
 * It does four things the rules do not have to:
 * 1. splits sentences and finds the speech once, for every rule: quoted spans
 *    (double quotes; single too with `skipSingleQuotes`) and a script's
 *    speech lines, which are speech by their node type (DEC:336);
 * 2. never passes a script's cue or parenthetical to a rule, and drops
 *    findings that START inside speech when `skipDialogue` is on, so a rule
 *    never has to think about dialogue;
 * 3. gives each rule state that lasts one section (`sectionState`), so a rule
 *    can look across paragraph breaks (repeated-opener, DEC:335);
 * 4. makes ids unique within a block, suffixing `~1`, `~2` to a repeat of the
 *    same id (./finding-id.ts says why ids are hashes, not offsets).
 *
 * Every collaborator is a parameter with a default (the registry, the
 * heuristic adverb oracle, Story's options), and the dictionary (T:1163)
 * arrives as one more.
 */
import { heuristicAdverbOracle } from './adverbs';
import { STYLE_DEFAULTS } from './defaults';
import type { StyleDictionary } from './dictionary';
import { findingId, sentenceHash } from './finding-id';
import { findQuotedSpans, inSpans, mergeSpans } from './quotes';
import { STYLE_RULES } from './registry';
import { splitSentences } from './sentences';
import type {
  AdverbOracle,
  Finding,
  Sentence,
  Span,
  StyleBlock,
  StyleCheckOptions,
  StyleContext,
  StyleRule,
} from './types';

export type { StyleBlock } from './types';

export interface CheckDeps {
  rules?: readonly StyleRule[];
  /** Overrides the dictionary's adverbs, or the heuristic without one. */
  adverbs?: AdverbOracle;
  /** The loaded word list (`loadStyleDictionary`), when the Style tool is on. */
  dictionary?: StyleDictionary;
}

/** Findings for each block of a section, keyed by block id, in block order. */
export type SectionFindings = Map<string, Finding[]>;

/**
 * Check one section's blocks (one scene, one chapter's own paragraphs), in
 * order. Every block gets an entry, empty when nothing was found. A new
 * section is a new call: that is what resets repeated-opener's count.
 */
export function checkSection(
  blocks: readonly StyleBlock[],
  options: StyleCheckOptions = STYLE_DEFAULTS,
  { rules = STYLE_RULES, dictionary, adverbs = dictionary?.adverbs ?? heuristicAdverbOracle }: CheckDeps = {},
): SectionFindings {
  const out: SectionFindings = new Map();
  const active = rules.filter((r) => options.enabled[r.id] === true);
  const states = new Map<string, unknown>();
  for (const block of blocks) {
    out.set(block.id, active.length === 0 ? [] : checkOne(block, options, active, adverbs, dictionary, states));
  }
  return out;
}

function checkOne(
  block: StyleBlock,
  options: StyleCheckOptions,
  active: readonly StyleRule[],
  adverbs: AdverbOracle,
  dictionary: StyleDictionary | undefined,
  states: Map<string, unknown>,
): Finding[] {
  if (block.text.trim() === '') return [];

  // Speech: quoted text, plus a script's dialogue lines. Cues and
  // parentheticals are not prose at all, whatever skipDialogue says.
  const dialogue: Span[] = [];
  const notProse: Span[] = [];
  for (const s of block.speech ?? []) (s.line === 'dialogue' ? dialogue : notProse).push({ start: s.start, end: s.end });
  const speech = mergeSpans(findQuotedSpans(block.text, { singleQuotes: options.skipSingleQuotes === true }), dialogue);
  let sentences = splitSentences(block.text, speech);
  if (notProse.length > 0) sentences = sentences.filter((s) => !inSpans(notProse, s.start));
  if (sentences.length === 0) return [];
  const isQuoted = (offset: number) => inSpans(speech, offset);

  // Hash each sentence once, however many rules flag it.
  const hashes = new Map<Sentence, string>();
  const hashOf = (s: Sentence) => {
    let h = hashes.get(s);
    if (h === undefined) hashes.set(s, (h = sentenceHash(s.text)));
    return h;
  };

  const seen = new Map<string, number>();
  const out: Finding[] = [];
  for (const rule of active) {
    // A context per rule, so `finding` can stamp the rule and hash the id,
    // and `sectionState` is the rule's own.
    const context: StyleContext = {
      blockId: block.id,
      text: block.text,
      options,
      adverbs,
      verbs: dictionary?.verbs,
      isQuoted,
      sectionState: <T>(init: () => T): T => {
        if (!states.has(rule.id)) states.set(rule.id, init());
        return states.get(rule.id) as T;
      },
      finding: (sentence, span, message, suggestion, alternatives) => ({
        id: findingId(block.id, rule.id, hashOf(sentence)),
        rule: rule.id,
        start: span.start,
        end: span.end,
        message,
        ...(suggestion === undefined ? {} : { suggestion }),
        ...(alternatives === undefined || alternatives.length === 0 ? {} : { alternatives }),
      }),
    };
    for (const finding of rule.check(sentences, context)) {
      if (options.skipDialogue && isQuoted(finding.start)) continue;
      const n = seen.get(finding.id) ?? 0;
      seen.set(finding.id, n + 1);
      out.push(n === 0 ? finding : { ...finding, id: `${finding.id}~${n}` });
    }
  }
  return out;
}

/** Check one block on its own: a section of one. */
export function checkBlock(block: StyleBlock, options: StyleCheckOptions = STYLE_DEFAULTS, deps: CheckDeps = {}): Finding[] {
  return checkSection([block], options, deps).get(block.id) ?? [];
}

/**
 * Check one section's blocks and flatten the findings, in block order. The
 * blocks are ONE section: a run of repeated openers counts across them. Call
 * it per section, or use `checkSection` for findings per block.
 */
export function checkBlocks(
  blocks: readonly StyleBlock[],
  options: StyleCheckOptions = STYLE_DEFAULTS,
  deps: CheckDeps = {},
): Finding[] {
  return [...checkSection(blocks, options, deps).values()].flat();
}
