import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { TOOLS } from '../src/tools/index.js';
import { LOCAL_ONLY, REMOTE_SAFE, isRemoteSafe } from '../src/lib/remote-tools.js';
import { INSTRUCTIONS } from '../src/lib/instructions.js';

describe('the tool surface', () => {
  test('every tool has a name, a description, a schema and a handler', () => {
    for (const tool of TOOLS) {
      assert.ok(tool.name, 'a tool has no name');
      assert.ok(tool.description?.length > 20, `${tool.name} needs a real description`);
      assert.equal(tool.inputSchema?.type, 'object', `${tool.name} schema`);
      assert.equal(typeof tool.handler, 'function', `${tool.name} handler`);
    }
  });

  test('tool names are unique', () => {
    const names = TOOLS.map((t) => t.name);
    assert.equal(new Set(names).size, names.length);
  });

  test('every tool declares readOnlyHint, truthfully', () => {
    // A client uses this to decide whether to ask the person first, so a tool
    // that mutates must never inherit `true` from a neighbour. Read tools are
    // named explicitly rather than inferred, so ADDING a write tool cannot
    // quietly land in the read list.
    const readOnly = new Set([
      'list_projects', 'get_project', 'search_project', 'get_outline', 'read_scene',
      'list_entities', 'get_entity', 'get_world', 'get_timeline', 'list_feedback',
      'lookup_word', 'list_word_favorites',
      // The rules reference (ezquill T:1015): GETs only.
      'lookup_rule',
      // Production reads. compile_prompt counts a use server-side, but changes
      // nothing a person wrote.
      'get_production', 'compile_prompt',
      // A first reader's report: reads a run, changes nothing.
      'get_reader_report',
      // Story threads (ezquill epic #71): rows, the derived map, proposals.
      'list_story_threads', 'get_thread_map_data', 'list_thread_proposals',
      // A campaign's Journal (ezquill T:994), as the DM sees it.
      'get_journal',
      // A campaign's Party (ezquill E:77): seats and their derived numbers.
      'get_party',
      // The style check's notes (ezquill T:1166): GETs, then ezQuill's rules in
      // process. Changes nothing, including the writer's ignored notes.
      'check_style',
    ]);

    for (const tool of TOOLS) {
      assert.equal(typeof tool.annotations?.readOnlyHint, 'boolean',
        `${tool.name} must declare readOnlyHint either way`);
      assert.equal(tool.annotations.readOnlyHint, readOnly.has(tool.name),
        `${tool.name} declares readOnlyHint=${tool.annotations.readOnlyHint}`);
    }
  });

  test('there is no tool that can accept a suggestion', () => {
    // The whole reason write_draft's `revise` is a real safeguard rather than a
    // gesture. A connector granted ezquill:write holds both Comment and Write,
    // so an agent able to propose would also be able to accept — and a
    // suggestion it can accept itself is a write with extra steps.
    //
    // ONE named exception, and it is about story threads, not prose:
    // review_thread_proposal decides story-thread proposals for the writer
    // (ezquill #915, by the owner's call). It changes no words in the
    // manuscript, every decision is undoable, and its description says it is
    // for when the writer asked. Named here so a second exception cannot
    // arrive without someone deciding it.
    const EXCEPTIONS = new Set(['review_thread_proposal']);
    for (const tool of TOOLS) {
      if (EXCEPTIONS.has(tool.name)) continue;
      assert.ok(!/accept/i.test(tool.name), `${tool.name} looks like it can accept a proposal`);
      assert.ok(
        !/accept/i.test(JSON.stringify(tool.inputSchema?.properties?.action ?? {})),
        `${tool.name} offers an accept action`
      );
    }
  });

  test('every tool is classified, and the lists do not rot', () => {
    // Three directions. A tool in NEITHER list fails, so adding one forces the
    // decision instead of defaulting it — which is the whole reason the remote
    // surface is an allowlist. A tool in BOTH is a contradiction. And a listed
    // name with no tool lets a list decay into a description of code that is
    // gone.
    for (const tool of TOOLS) {
      const remote = isRemoteSafe(tool.name);
      const local = LOCAL_ONLY.has(tool.name);
      assert.ok(remote || local, `${tool.name} is in neither REMOTE_SAFE nor LOCAL_ONLY`);
      assert.ok(!(remote && local), `${tool.name} is in both lists`);
    }

    const names = new Set(TOOLS.map((t) => t.name));
    for (const listed of [...REMOTE_SAFE, ...LOCAL_ONLY]) {
      assert.ok(names.has(listed), `${listed} is listed but no longer exists`);
    }
  });

  test('the remote surface serves no sign-in tool', () => {
    // Over a connector the CLIENT owns the OAuth flow. A sign-in offered here
    // would sign the SERVER in as somebody, which is not what the caller asked
    // for.
    for (const name of LOCAL_ONLY) {
      assert.ok(!isRemoteSafe(name), `${name} must not be remote-safe`);
    }
  });
});

describe('instructions', () => {
  test('stays within its budget', () => {
    // Charged to every session on every client, unlike a skill, which is
    // fetched on demand and can afford hundreds of lines.
    //
    // 6000 until the storyboard's three lines (ezquill #705), which it was
    // already 3 bytes short of. Raised by exactly that paragraph rather than
    // trimming other rules to make room; a further rise should cut first.
    // The comic's panels (ezquill #710) fit by folding into that paragraph.
    // The first reader (ezquill #898) fit by cutting the backfill line and the
    // upload steps, both of which manage_production's own description carries.
    // Story threads (ezquill #915) fit by cutting the outline's points
    // sentence, which manage_outline's own description carries.
    // Campaigns (ezquill E:82) fit by cutting the take-upload sentence and
    // tightening the compile-fix paragraph; both tools' descriptions carry them.
    // The rest of E:82 (rules, worlds, the Party, the Journal) fit in one
    // rewritten campaign line, by cutting set_aim / set_alternate_titles
    // (manage_outline's description carries them) and the numbering and
    // real-combatant clauses (the general numbering rule and set_encounter's
    // UNKNOWN_COMBATANT carry those).
    assert.ok(Buffer.byteLength(INSTRUCTIONS, 'utf8') < 6250);
  });

  test('carries the facts an agent cannot infer from the schemas', () => {
    for (const fragment of ['read_scene', 'block', 'NO score', 'context']) {
      assert.ok(INSTRUCTIONS.includes(fragment), `instructions must mention ${fragment}`);
    }
  });

  test('names the running version, so a stale client is visible in-session', async () => {
    // A client caching an older tool list looks exactly like a server that
    // never had the tool. Asserted against package.json rather than a literal,
    // for the same reason SERVER_VERSION is read from it.
    const { SERVER_VERSION } = await import('../src/lib/version.js');
    assert.ok(
      INSTRUCTIONS.includes(SERVER_VERSION),
      `instructions must name the running version (${SERVER_VERSION})`
    );
  });
});
