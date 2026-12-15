/**
 * weak-verb-adverb (E:96): a plain verb propped up by an -ly adverb ("ran
 * quickly", "said softly"), where one stronger verb would do ("sprinted",
 * "murmured").
 *
 * The VERB side is a list: common, general verbs that most often carry a
 * manner adverb, with their inflections. The list below is ours and works
 * with no dictionary. The dictionary (T:1163, `context.verbs`, loaded when
 * the Style tool is on) adds its own plain verbs, with every inflection, and
 * for each up to eight stronger verbs from WordNet's troponyms ("sprint" is a
 * way to "run"), which the finding carries as `alternatives`. Never applied
 * (DEC:338): the writer picks one and types it.
 *
 * The ADVERB side is the `AdverbOracle`, so "looked lovely" (an adjective) is
 * not flagged; with the dictionary loaded, the oracle is the lexicon's own
 * list of adverbs.
 */
import type { Finding, StyleRule } from '../types';

/** Base forms whose inflections are regular (with the usual spelling rules). */
const REGULAR = [
  'walk', 'talk', 'look', 'move', 'smile', 'laugh', 'cry', 'close', 'open', 'turn', 'pull', 'push',
  'nod', 'shout', 'call', 'ask', 'answer', 'reply', 'jump', 'step', 'climb', 'touch', 'kiss', 'pick',
  'stare', 'watch', 'wait', 'work', 'play', 'breathe', 'listen', 'drop', 'place',
  'stop', 'start', 'try', 'want', 'need', 'use', 'live', 'die', 'love', 'like', 'hate', 'dress',
  'cook', 'clean', 'fill', 'empty', 'hurry', 'rush', 'knock', 'tap', 'grab', 'carry',
  'enter', 'exit', 'return', 'arrive', 'glance', 'wave', 'point', 'lean', 'rest', 'roll',
];

/** Irregular forms, every one listed. */
const IRREGULAR = [
  'run', 'runs', 'ran', 'running', 'go', 'goes', 'went', 'gone', 'going', 'say', 'says', 'said',
  'saying', 'eat', 'eats', 'ate', 'eaten', 'eating', 'speak', 'speaks', 'spoke', 'spoken',
  'speaking', 'sit', 'sits', 'sat', 'sitting', 'stand', 'stands', 'stood', 'standing', 'come',
  'comes', 'came', 'coming', 'get', 'gets', 'got', 'getting', 'take', 'takes', 'took', 'taken',
  'taking', 'fall', 'falls', 'fell', 'fallen', 'falling', 'write', 'writes', 'wrote', 'written',
  'writing', 'think', 'thinks', 'thought', 'thinking', 'hold', 'holds', 'held', 'holding', 'leave',
  'leaves', 'left', 'leaving', 'put', 'puts', 'putting', 'shut', 'shuts', 'shutting', 'hit', 'hits',
  'hitting', 'shake', 'shakes', 'shook', 'shaken', 'shaking', 'drink', 'drinks', 'drank',
  'drinking', 'sleep', 'sleeps', 'slept', 'sleeping', 'drive', 'drives', 'drove', 'driven',
  'driving', 'fly', 'flies', 'flew', 'flying', 'throw', 'throws', 'threw', 'thrown', 'throwing',
  'tell', 'tells', 'told', 'telling', 'see', 'sees', 'saw', 'seen', 'seeing', 'make', 'makes',
  'made', 'making', 'do', 'does', 'did', 'done', 'doing', 'break', 'breaks', 'broke', 'broken',
  'breaking', 'swim', 'swims', 'swam', 'swimming', 'sing', 'sings', 'sang', 'singing',
];

const VOWELS = 'aeiou';
const DOUBLING = new Set(['step', 'stop', 'drop', 'grab']);

/** Regular inflections: walk → walks, walked, walking; nod → nodded; cry → cried. */
function inflect(base: string): string[] {
  const last = base[base.length - 1];
  const prev = base[base.length - 2];
  if (last === 'e') return [base, `${base}s`, `${base}d`, `${base.slice(0, -1)}ing`];
  if (last === 'y' && !VOWELS.includes(prev)) {
    const stem = base.slice(0, -1);
    return [base, `${stem}ies`, `${stem}ied`, `${base}ing`];
  }
  const sibilant = /(?:s|sh|ch|x|z)$/.test(base);
  const s = sibilant ? `${base}es` : `${base}s`;
  // Consonant, vowel, consonant in one syllable doubles: nod → nodded. Only
  // three-letter bases are safe to guess ("open" and "exit" do not double),
  // so the four-letter ones that do are listed.
  const cvc = base.length === 3 && !VOWELS.includes(base[0]) && VOWELS.includes(prev) && !VOWELS.includes(last) && !'wxy'.includes(last);
  const doubles = cvc || DOUBLING.has(base);
  const stem = doubles ? base + last : base;
  return [base, s, `${stem}ed`, `${stem}ing`];
}

export const WEAK_VERBS: ReadonlySet<string> = new Set([...REGULAR.flatMap(inflect), ...IRREGULAR]);

export const weakVerbAdverb: StyleRule = {
  id: 'weak-verb-adverb',
  label: 'Weak verb + adverb',
  check(sentences, ctx) {
    return sentences.flatMap((s) => {
      const out: Finding[] = [];
      for (let i = 0; i + 1 < s.words.length; i++) {
        const verb = s.words[i];
        const adverb = s.words[i + 1];
        const lemma = ctx.verbs?.lemmaOf(verb.lower);
        if ((lemma === undefined && !WEAK_VERBS.has(verb.lower)) || !ctx.adverbs.isAdverb(adverb.lower)) continue;
        // Only a space between them: "ran, quickly" is two thoughts.
        if (!/^\s+$/.test(ctx.text.slice(verb.end, adverb.start))) continue;
        const span = { start: verb.start, end: adverb.end };
        const stronger = lemma === undefined ? [] : ctx.verbs!.strongerFor(lemma);
        const ask = `one verb that means "${verb.text} ${adverb.text}"`;
        out.push(
          ctx.finding(
            s,
            span,
            `"${ctx.text.slice(span.start, span.end)}" props a plain verb up with an adverb.`,
            stronger.length > 0 ? `Try ${ask}, such as ${stronger.slice(0, 3).join(', ')}.` : `Try ${ask}.`,
            stronger.length > 0 ? stronger : undefined,
          ),
        );
        i++;
      }
      return out;
    });
  },
};
