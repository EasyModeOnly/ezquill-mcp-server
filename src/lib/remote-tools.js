/**
 * Which tools may be served over the REMOTE transport.
 *
 * # An allowlist, not a denylist, and that is the whole point
 *
 * Every tool in this server today is a call to the ezQuill REST API, so nothing
 * is unsafe to expose and this list is currently total. It exists anyway,
 * because the two shapes fail in opposite directions:
 *
 *   - a denylist means every tool added from now on is remotely exposed BY
 *     DEFAULT, and the mistake is invisible — nothing fails, a capability is
 *     simply reachable from the internet that nobody meant to publish.
 *   - an allowlist means a new tool is local-only until somebody adds it here,
 *     and the mistake is a missing tool, which gets reported.
 *
 * ezmodo learned this the expensive way: six of their tools operated on the
 * local machine, and one interpolated caller-supplied strings into a shell.
 * Over stdio the blast radius is the caller's own shell; over a remote
 * connector it was arbitrary command execution reachable by any authenticated
 * caller. Two of their tools also LOOKED local and were not, so judging by name
 * would have gutted the connector.
 *
 * The rule for adding one: trace the handler. If it only calls the ezQuill API,
 * it belongs here. If it touches the filesystem, a child process or the working
 * directory, it does not.
 *
 * A tool must appear in exactly ONE of the two lists below, and a test fails if
 * any tool appears in neither — so adding one forces the decision to be made
 * rather than defaulted.
 */
export const REMOTE_SAFE = new Set([
  'list_projects',
  'get_project',
  'search_project',
  'get_outline',
  'read_scene',
  'list_entities',
  'get_entity',
  'get_timeline',
  'list_feedback',
  // The dictionary. Both only call the ezQuill API: the lexicon is reference
  // data, and the favourites are the caller's own, read-only. Starring is not
  // offered at all — a delegated token may never write under /me.
  'lookup_word',
  'list_word_favorites',
  // The rules reference (ezquill T:1015): GETs under /rules, reference data
  // the same for every caller. API calls only.
  'lookup_rule',
  // Production reads (ezquill epic #38). These call the WEB APP's routes, not
  // the API — the prompt compiler and the production summaries are its
  // TypeScript — with the caller's own token, which the route forwards to the
  // API. Nothing touches this machine. EZQUILL_APP_BASE_URL is set per
  // environment in terraform/mcp.tf.
  'get_production',
  'compile_prompt',
  // Writes. Remote-safe for the same reason the reads are: every one is a call
  // to the ezQuill API, constrained by the consent scopes on the caller's own
  // token. Nothing here touches this machine.
  // create_project calls POST /projects and the nodes batch, nothing else. It
  // needs ezquill:write like every other write, which the API enforces on the
  // method (ezquill#185 is why that gate exists) — the tool adds no path around it.
  'create_project',
  'manage_outline',
  'write_draft',
  // Storyboard frames (ezquill epic #56): the nodes batch, content and PATCH
  // routes plus a version snapshot. API calls only.
  'manage_storyboard',
  // A comic's panels (ezquill epic #57): the same routes, plus the two
  // panel routes (lettering, boxes). API calls only.
  'manage_comic',
  'manage_entity',
  'manage_cast',
  // Worlds (ezquill E:76, T:1014): the API's /worlds and /projects/{id}/worlds
  // routes, with the caller's own token. API calls only.
  'get_world',
  'manage_world',
  'manage_timeline',
  'manage_feedback',
  // Takes, stills, cues, cuts and production status: API writes (plus one
  // compile read from the web app for record_take), scoped like the rest.
  'manage_production',
  // The first reader (ezquill epic #70): the API's reader routes and the web
  // app's /api/ai/first-reader route, with the caller's own token. API calls only.
  'get_reader_report',
  'manage_first_reader',
  'read_as_first_reader',
  // Story threads (ezquill epic #71): the API's story-thread, touch, proposal
  // and map-data routes, with the caller's own token. API calls only.
  'list_story_threads',
  'get_thread_map_data',
  'list_thread_proposals',
  'manage_story_thread',
  'add_thread_touch',
  'review_thread_proposal',
  // A campaign's Journal (ezquill T:994): GET /reveals and /players, and the
  // reveal preview and propose routes. API calls only.
  'get_journal',
  'propose_reveal',
  // A campaign's Party (ezquill E:77, T:1016): the seats, worlds, /me/library
  // and rules routes, with the caller's own token. API calls only.
  'get_party',
  'manage_party',
  // The style check (ezquill T:1166): GETs of the project, the node, its
  // blocks and /style-check, then ezQuill's rules run in this process over
  // what was read. The only file it reads is its own copy of those rules
  // (src/vendor/ezquill), a fixed path inside this package that no caller
  // can name. No shell, no caller-controlled path.
  'check_style',
]);

export const isRemoteSafe = (name) => REMOTE_SAFE.has(name);

/**
 * Tools served ONLY on the local surface, each with the reason it is excluded.
 *
 * Both of these bind a loopback port and shell out to a browser, neither of
 * which means anything inside a container. And over a remote connector the
 * CLIENT runs its own OAuth against this service, so a second sign-in offered
 * inside the tool surface is inert — it would sign the SERVER in as somebody,
 * which is not what the caller is asking for and would be a confusing thing to
 * let them do.
 */
export const LOCAL_ONLY = new Set(['authenticate', 'sign_out']);

export const isLocalOnly = (name) => LOCAL_ONLY.has(name);
