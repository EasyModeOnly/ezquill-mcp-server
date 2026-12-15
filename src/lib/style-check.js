/**
 * ezQuill's style check, run here (ezquill T:1166, DEC:350).
 *
 * # The copy, and how it runs
 *
 * src/vendor/ezquill/ is a BYTE-FOR-BYTE copy of the style check's TypeScript
 * from ezQuill's main, each file at its own path there (the engine in
 * lib/style-check, and the editor's adapter that turns a project's settings
 * into engine options). scripts/check-style-copy.mjs writes it and fails when
 * it drifts; never edit it here.
 *
 * It is TypeScript and this package is plain JS with no build step, so it is
 * loaded the way ezQuill's seed loads the app's modules
 * (scripts/seed/ts-hooks.mjs there): Node's own `stripTypeScriptTypes`, behind
 * module hooks that
 *   - resolve `@/…` to the copy's root, and an extensionless `./x` from a
 *     copied file to `x.ts` or `x/index.ts`, as tsconfig does in ezQuill;
 *   - load a copied .ts with its types stripped.
 * Both act ONLY on URLs inside the copy, so nothing else this process imports
 * is touched. Two other routes were rejected: a transpiled .js copy (the drift
 * check would then compare a transform's output rather than bytes, and need a
 * transpiler), and Node's native .ts loading, which refuses any file under
 * node_modules (where npx installs this package) and resolves neither `@/`
 * nor an extensionless import.
 *
 * The cost: Node 22.15 or later (`module.registerHooks`). The engine is
 * imported lazily, on the first check_style call, so on an older Node only
 * that tool refuses, saying why; every other tool is unaffected.
 *
 * The dictionary word list (data/words.json, DEC:340) is read from the copy
 * directly and handed to the engine, as the editor does once it has loaded
 * it, so a weak verb gets its stronger verbs here too.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import * as nodeModule from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const VENDOR = new URL('../vendor/ezquill/', import.meta.url);
const VENDOR_PREFIX = VENDOR.href;
const CANDIDATES = ['', '.ts', '.tsx', '/index.ts'];

let loading = null;
let hooked = false;

function firstFile(base) {
  for (const suffix of CANDIDATES) {
    const path = base + suffix;
    if (existsSync(path) && statSync(path).isFile()) return path;
  }
  return null;
}

const inCopy = (url) => typeof url === 'string' && url.startsWith(VENDOR_PREFIX);

function installHooks() {
  if (hooked) return;
  hooked = true;
  nodeModule.registerHooks({
    resolve(specifier, context, nextResolve) {
      if (inCopy(context.parentURL)) {
        let base = null;
        if (specifier.startsWith('@/')) base = fileURLToPath(new URL(specifier.slice(2), VENDOR));
        else if (specifier.startsWith('./') || specifier.startsWith('../')) {
          base = fileURLToPath(new URL(specifier, context.parentURL));
        }
        const file = base && firstFile(base);
        if (file) return { url: pathToFileURL(file).href, shortCircuit: true };
      }
      return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
      if (inCopy(url) && /\.tsx?$/.test(url)) {
        const code = readFileSync(fileURLToPath(url), 'utf8');
        const source = nodeModule.stripTypeScriptTypes(code, { mode: 'transform', sourceUrl: url });
        return { format: 'module', source, shortCircuit: true };
      }
      return nextLoad(url, context);
    },
  });
}

/**
 * The copied adapter and engine, plus the dictionary, loaded once per
 * process. Throws, naming the Node needed, where the runtime cannot load them.
 */
export function loadStyleCheck() {
  loading ??= (async () => {
    if (typeof nodeModule.registerHooks !== 'function' || typeof nodeModule.stripTypeScriptTypes !== 'function') {
      throw new Error(`The style check needs Node 22.15 or later to run here; this server is on ${process.version}.`);
    }
    installHooks();
    const adapter = await import(new URL('components/editor/style-check/adapter.ts', VENDOR).href);
    const engine = await import(new URL('lib/style-check/index.ts', VENDOR).href);
    const words = JSON.parse(readFileSync(new URL('lib/style-check/data/words.json', VENDOR), 'utf8'));
    return { adapter, engine, dictionary: engine.createStyleDictionary(words) };
  })().catch((err) => {
    loading = null;
    throw err;
  });
  return loading;
}
