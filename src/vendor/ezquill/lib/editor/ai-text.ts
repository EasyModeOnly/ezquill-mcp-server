/**
 * Where a piece of text came from, as far as the manuscript records it
 * (epic #69, AI authorship).
 *
 * Text accepted from AI is wrapped in an `aiText` mark in the Tiptap document
 * itself, so the record lives in `nodes.document` and moves with the text
 * through splits, merges, versions and restores with no bookkeeping beside it.
 * The API derives each node's AI characters from the mark (migration 000069),
 * and the client counts the same way (`charCountsOfJson`, ./plain-text.ts).
 *
 * The mark is defined in components/editor/AiTextMark.ts. This module holds
 * only what non-editor code needs to name it, so the derivations here and in
 * lib/editor do not import a Tiptap extension.
 */

/** The mark's name in the schema and in stored JSON. Never rename it: stored documents carry it. */
export const AI_TEXT_MARK = 'aiText';

/** The class the mark renders with. Unstyled unless a view turns the highlight on. */
export const AI_TEXT_CLASS = 'ai-text';

/**
 * Who wrote text being put into the draft by `applyRewrite`.
 *
 * - `ai`: the writer accepted it from AI — the selection toolbar's rewrite,
 *   tighten, expand, shift tone and continue, Draft this line, Write it.
 *   Also a connector `revise` proposal on accept: it arrives as a suggested
 *   edit whose comment says `origin: 'ai'` (#888, `suggestionOrigin`).
 * - `person`: a person wrote it — a collaborator's suggested edit (a comment
 *   with a `replacement` and no AI origin), or a synonym the writer picked.
 *
 * Required at every call, with no default: a default would decide for the next
 * caller, and either choice is wrong for half of them.
 */
export type TextOrigin = 'ai' | 'person';
