/**
 * The dictionary-backed checks (T:1163, DEC:340): a small word list made from
 * the ezQuill dictionary ahead of time, run in the browser. Nothing is looked
 * up while the writer writes, and no sentence leaves the page.
 *
 * The list is ./data/words.json, written by `make style-words`
 * (api/cmd/style-words, which says how each word is chosen) and committed.
 * It holds:
 * - `adverbs`: the -ly words Open English WordNet lists as adverbs, less the
 *   ones that do not say how a thing is done ("early", "weekly", "only").
 *   So "quickly" is an adverb and "family", "holy" and "lovely" are not,
 *   which the heuristic (./adverbs.ts) could only guess from a hand list.
 * - `verbs`: the plain verbs the weak-verb rule knows, each with its
 *   inflected forms and up to eight stronger verbs from WordNet's troponyms.
 *
 * LOADING IS LAZY. `loadStyleDictionary` imports the JSON dynamically, so the
 * bundler puts it in a chunk of its own, fetched only when the Style tool is
 * switched on, and never in the editor's first load. Until it arrives the
 * engine runs on the heuristic, and a finding upgrades (gains its stronger
 * verbs) on the next check after it loads. Import this module, never the
 * JSON: a static import of the data would put it back in the main bundle.
 */
import type { AdverbOracle, VerbLexicon } from './types';

/** The shape of ./data/words.json. */
export interface StyleWordsData {
  notice: string;
  version: string;
  adverbs: readonly string[];
  verbs: ReadonlyArray<{ verb: string; forms: readonly string[]; stronger: readonly string[] }>;
}

/** What the engine takes from the list (`CheckDeps.dictionary`). */
export interface StyleDictionary {
  adverbs: AdverbOracle;
  verbs: VerbLexicon;
  /** The list's date, for a "dictionary as of" line. */
  version: string;
}

/** The dictionary over a loaded list. Pure; tests pass their own data. */
export function createStyleDictionary(data: StyleWordsData): StyleDictionary {
  const adverbs = new Set(data.adverbs);
  const lemmas = new Map<string, string>();
  const stronger = new Map<string, readonly string[]>();
  // A verb's own base wins over another verb's form ("lay" is a verb of its
  // own, not only the past of "lie"), so bases go in first.
  for (const { verb, stronger: words } of data.verbs) {
    lemmas.set(verb, verb);
    stronger.set(verb, words);
  }
  for (const { verb, forms } of data.verbs) {
    for (const form of forms) if (!lemmas.has(form)) lemmas.set(form, verb);
  }
  return {
    version: data.version,
    adverbs: { isAdverb: (word) => adverbs.has(word) },
    verbs: {
      lemmaOf: (word) => lemmas.get(word),
      strongerFor: (lemma) => stronger.get(lemma) ?? [],
    },
  };
}

let loading: Promise<StyleDictionary> | null = null;

/**
 * The committed list, fetched once per page and shared. A failed fetch is
 * not cached, so the next call tries again.
 */
export function loadStyleDictionary(): Promise<StyleDictionary> {
  loading ??= import('./data/words.json')
    .then((mod) => createStyleDictionary(((mod as { default?: StyleWordsData }).default ?? mod) as StyleWordsData))
    .catch((err: unknown) => {
      loading = null;
      throw err;
    });
  return loading;
}
