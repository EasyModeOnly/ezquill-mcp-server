/**
 * A finding's stable id (E:96, T:1162): `<blockId>:<rule>:<hash>`.
 *
 * A dismissal is keyed on it, so it must survive edits ELSEWHERE in the block.
 * An offset would not: typing one word in the first sentence moves every
 * finding after it. So the id names the sentence by its TEXT, hashed after
 * folding runs of whitespace (a double space is not a different sentence).
 * Editing the flagged sentence itself changes the id, and that is right: the
 * writer dismissed a sentence that no longer exists.
 *
 * When one sentence holds two findings of the same rule, or a block repeats a
 * sentence word for word ("No. No."), the engine suffixes the later ones
 * `~1`, `~2` in reading order (./engine.ts), so ids stay unique.
 *
 * The hash is two 32-bit FNV-1a lanes with different offset bases, giving 64
 * bits in base 36. It is not cryptographic and need not be: the space it must
 * not collide in is the sentences of one block under one rule.
 */

/**
 * One FNV-1a step: xor, then multiply by the 32-bit FNV prime 2^24 + 0x193,
 * spelt as a shift and a small multiply (exact in a double) rather than
 * `Math.imul`, which was most of the engine's time inside Jest's sandbox.
 */
const step = (h: number, c: number) => {
  const x = (h ^ c) >>> 0;
  return ((x << 24) + x * 0x193) >>> 0;
};
const isSpaceCode = (c: number) => c === 32 || (c >= 9 && c <= 13) || c === 160 || c === 0x2028 || c === 0x2029;

/**
 * The sentence's hash, with whitespace folded as it goes: leading and
 * trailing whitespace ignored, any run inside counted as one space. Done in
 * one pass rather than with a regex first, because it runs once per flagged
 * sentence and was the engine's second-largest cost.
 */
export function sentenceHash(sentenceText: string): string {
  let a = 0x811c9dc5;
  let b = 0x01234567;
  let started = false;
  let space = false;
  for (let i = 0; i < sentenceText.length; i++) {
    const c = sentenceText.charCodeAt(i);
    if (isSpaceCode(c)) {
      space = started;
      continue;
    }
    if (space) {
      a = step(a, 32);
      b = step(b, 32);
      space = false;
    }
    a = step(a, c);
    b = step(b, c);
    started = true;
  }
  return a.toString(36).padStart(7, '0') + b.toString(36).padStart(7, '0');
}

/** The id, given the sentence's hash (the engine hashes each sentence once). */
export function findingId(blockId: string, rule: string, hash: string): string {
  return `${blockId}:${rule}:${hash}`;
}
