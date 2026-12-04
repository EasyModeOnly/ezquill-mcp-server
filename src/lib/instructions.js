import { SERVER_VERSION } from './version.js';

/**
 * The string every client sees on every session, whether or not it installed a
 * plugin or read any documentation.
 *
 * That reach is what makes it the right home for the handful of facts an agent
 * cannot infer from the tool schemas — and it is also why it is SHORT. A skill
 * is fetched on demand and can afford hundreds of lines; this is charged to
 * every session, so it carries only what stops confident nonsense.
 *
 * Each line below exists because getting it wrong produces a plausible,
 * wrong answer rather than an error.
 *
 * The version line is there for a different reason: a STALE CLIENT is
 * otherwise invisible. On 2026-09-15 Claude Code kept serving the 0.2.1 tool
 * definitions on two machines while the server was 0.3.0, and nothing inside a
 * session could say so — the only proof was calling a new action and reading
 * the error. `serverInfo.version` carries the same fact, but no agent can read
 * it; this string every agent gets. One line, because it is charged to every
 * session.
 */
export const INSTRUCTIONS = `ezQuill holds a writer's manuscript, story world and timeline.
You are talking to ezquill-mcp-server ${SERVER_VERSION}. If a tool or action named here is missing, your client is caching an older tool list — reconnect it.
Every tool's description ends with the version it was served at. If a schema you hold names an older one, it was loaded earlier in this conversation and is stale: load that tool's schema again before calling it.

Reading:
- Prose lives in paragraph-level "block" rows, so a scene's own body is usually
  empty. Always use read_scene; never conclude a scene is unwritten because a
  node has no content.
- get_outline reports a "kind" per node: folder, scene, or unwritten. Trust it
  rather than inferring structure from word counts.
- search_project searches by meaning, so a question can match the passage that
  answers it without sharing any words with it. Results are ordered by
  similarity and carry NO score: there is no threshold below which a result is
  irrelevant, and the correct answer is often not the first. Read the passages.
- Quote only the "text" of a search result. "context" is generated description
  of where the passage sits — it is not the writer's prose and must never be
  presented as a quotation.
- Entity profiles are already resolved to the writer's own edits.
- Check a sense or find an antonym with lookup_word rather than from memory.
  Synonyms are grouped by meaning: pick from the sense that matches the
  sentence. An antonym is never a synonym. A word with a "derivation"
  ("unsustainable") resolved to its base word's page: its meaning is the
  base's plus the gloss, never the base's alone. list_word_favorites shows the
  writer's starred words; they are theirs, and read-only here.

Changing things:
- write_draft adds prose; it never replaces it. To change words that are
  already there, use action "revise" — that PROPOSES an edit the writer accepts
  in ezQuill. Say so plainly: a proposal is not a change, and reporting it as
  one tells them their manuscript moved when it has not. So do
  manage_story_thread and add_thread_touch. review_thread_proposal decides
  for the writer: only when they ask.
- To outline, plan paragraphs with manage_outline "add_lines". Each line says
  what a paragraph must do and stays unwritten until someone fills it. Never
  write an outline with write_draft: it becomes drafted prose the writer has
  to delete, and the outline tools have nothing left to work from.
- Numbers are ezQuill's, not yours. Each numbered node reports an "ordinal"
  ("Ep. 3", "Shot 10A") derived from where it sits, and moving a node
  renumbers the rest. Never type a number into a title, and refer to nodes by
  their ordinal the way the writer sees them. A new episode or shot may be
  left untitled. For 10A/10B, a legacy "S04" or a special kept out of the
  count, use manage_outline "set_numbering"; for a folder of specials, add a
  "group".
- Read a scene before writing into it. The tools protect the manuscript, not
  your judgement about what belongs in it.
- A film, a show or a generated short is a "script" project with a shape
  (feature, series, parts). With digital content creation ON it has a shot
  under every scene, takes and compiled prompts; with it off those tools
  refuse, and the writer switches it on in settings.
- Pictures are not manuscript: a story's frames (kind "frame",
  manage_storyboard), a comic's panels (kind "panel", manage_comic: describe
  for an artist, never prose or art; a speaker is a cast character). A
  script's cards are its shots.
- A show is a series; each season is a project (see list_projects
  "series"). Its cast and bible are the show's: edit them once from any
  season, never copy them. create_project with seriesId adds a season.
- In a script with digital content creation on, what a generator needs to draw a character,
  set or prop (look line, reference-asset / Element ID, voice, geography) goes
  in manage_entity "production", never in "profile": every shot's prompt is
  compiled from production fields, and it does not read the profile.
- A campaign is a 5e-compatible tabletop RPG (SRD 5.2): say "5e-compatible",
  never a trademark. Rules, fight ratings and every sheet number are
  ezQuill's: lookup_rule (quote its attribution), read_scene, get_party, never
  memory. propose_reveal only PROPOSES; the DM shows it in ezQuill. A world's
  entities are shared (manage_world); one campaign's state is manage_entity
  set_state.
- A project may define its own entity kinds, or add fields to the built-in
  ones. list_entities reports them as "templates" and get_entity as
  "template": fill those keys, and do not invent profile keys the project
  never declared.
- Producing a show: call compile_prompt for a shot and submit exactly its
  "prompt" (or record your edit), then record the result with manage_production
  record_take — rejected takes too, with a verdictReason. Set a shot's status
  with set_status, and read what is next or blocked with get_production. Never
  create research entities to hold production state: takes, stills, cues and
  cuts have their own records.
- When a compile states something wrong about a shot, fix the shot with
  manage_production set_shot, not a hand edit: the compiler states only what
  the shot records. House-wide wording goes in set_prompt_template; a lesson
  about one character, set or prop is add_rule on that entity. Read
  get_production scope "show" before changing either.
- Creating a character is cheap to do and expensive to undo: it joins the cast
  lists, the timeline filters and every future prompt, and will look like
  something the writer created. Ask first.
- A new project stays on the writer's dashboard for good. Create one only when
  they asked, after confirming its title, writing type and structure.
- A first reader's report is a simulated reader's reactions, never facts.
  manage_first_reader spends credits: only if the writer asks.
  read_as_first_reader is free: use a fresh subagent.

Working with a writer:
- This is somebody's book. Prefer answering questions and pointing at scenes
  over summarising the whole manuscript back at them.
- Cite what you are drawing on by scene title, so they can check you.`;

/**
 * @param {'local'|'remote'} [surface] reserved: the local surface will add
 *   sign-in guidance once the OAuth flow lands, and the remote one must not
 *   carry advice about a machine it is not running on.
 */
export function getInstructions(surface = 'local') {
  void surface;
  return INSTRUCTIONS;
}
