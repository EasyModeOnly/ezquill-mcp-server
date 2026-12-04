/**
 * Failures an agent has to be able to act on, named by CODE rather than prose.
 *
 * Every one of these reaches a language model, and the model has to decide what
 * to do next: sign in, pick a different project, stop asking. Matching on a
 * message string works until somebody improves the wording, and then it fails
 * INVISIBLY — the agent keeps running and quietly does the wrong thing. So the
 * code is the contract and the message is for the human reading the transcript.
 */

export const Code = {
  /** No usable credential. The client should sign in and retry. */
  NOT_AUTHENTICATED: 'NOT_AUTHENTICATED',
  /** Signed in, but this connection was not granted what the call needs. */
  FORBIDDEN_SCOPE: 'FORBIDDEN_SCOPE',
  /** Signed in and permitted, but the person has no projects yet. */
  NO_PROJECTS: 'NO_PROJECTS',
  /**
   * Semantic search is not configured in this deployment.
   *
   * Deliberately NOT an empty result list. An empty list is a claim about the
   * writer's own manuscript — that it contains nothing relevant — and reporting
   * a missing service as that claim is how an agent tells somebody their book
   * is empty.
   */
  SEARCH_UNAVAILABLE: 'SEARCH_UNAVAILABLE',
  /** The caller cannot see this, or it does not exist. Deliberately one code. */
  NOT_FOUND: 'NOT_FOUND',
  /** Somebody else changed the prose since it was read. */
  STALE_CONTENT: 'STALE_CONTENT',
  /**
   * A node type this project's writing type has no word for.
   *
   * Refused HERE because the API will not refuse it: `node_type` is open TEXT,
   * so an invented level is stored and rendered as though it were real. The
   * detail carries the allowed levels, so the agent can correct itself.
   */
  UNKNOWN_NODE_TYPE: 'UNKNOWN_NODE_TYPE',
  /**
   * The project was created and its structure was not.
   *
   * Its own code because the obvious retry — calling create_project again —
   * makes a SECOND project. The detail carries the projectId so the structure
   * can be added to the one that exists.
   */
  STRUCTURE_FAILED: 'STRUCTURE_FAILED',
  // A production tool on a script with digital content creation switched off
  // (ezquill epic #48): the shots, takes and prompts exist only with it on.
  PRODUCTION_OFF: 'PRODUCTION_OFF',
  // A storyboard tool on a project whose storyboard is switched off, or whose
  // writing type has no frames (ezquill epic #56). The writer switches it on
  // in the project's settings; nothing is deleted while it is off.
  STORYBOARD_OFF: 'STORYBOARD_OFF',
  // A comic tool on a project that is not a comic (ezquill epic #57). Its
  // pictures are a story's frames or a script's shots, with tools of their own.
  NOT_A_COMIC: 'NOT_A_COMIC',
  /**
   * The owner's plan does not allow this (the API's 403 `plan_limit`): storage
   * full, the project limit reached. Not FORBIDDEN_SCOPE — granting the
   * connection more cannot help, and the API's message already says what can.
   */
  PLAN_LIMIT: 'PLAN_LIMIT',
  /**
   * finalize_upload before the bytes arrived (epic #39). Not STALE_CONTENT,
   * which the generic 409 mapping would say: nobody changed anything, the PUT
   * has simply not landed yet, and finalizing again afterwards is the fix.
   */
  UPLOAD_INCOMPLETE: 'UPLOAD_INCOMPLETE',
  /**
   * Too many calls in a short time (a 429 the retries in api.js could not wait
   * out). Its own code, never NOT_FOUND or REQUEST_FAILED: a throttle says
   * nothing about the project, and an agent told "not found" stops looking for
   * something that exists. Nothing was done, so the same call is safe to make
   * again after the wait (`retryAfterSeconds` when the server named one).
   */
  RATE_LIMITED: 'RATE_LIMITED',
  /**
   * The rules reference (the SRD 5.2, ezquill T:961) is not loaded on this
   * server: the API's 503 on /rules. Never an empty result, for the reason
   * SEARCH_UNAVAILABLE is not one: "nothing found" is a claim about the rules,
   * and a server with none loaded has not looked.
   */
  RULES_UNAVAILABLE: 'RULES_UNAVAILABLE',
  /**
   * An encounter combatant that resolves to nothing: no SRD monster by that
   * slug, or no homebrew monster by that id in the campaign. Refused rather
   * than stored, so an invented creature never reaches an encounter with a
   * challenge rating from memory.
   */
  UNKNOWN_COMBATANT: 'UNKNOWN_COMBATANT',
  /**
   * A connected application may only PROPOSE a reveal (ezquill T:994,
   * DEC:255): the API's 403 `connector_propose_only` for showing, confirming,
   * retracting or discarding one. Not FORBIDDEN_SCOPE: no grant lifts it, and
   * reconnecting cannot help. The DM does it in ezQuill.
   */
  PROPOSE_ONLY: 'PROPOSE_ONLY',
  /**
   * The person's ROLE does not allow it, though the connection's scope does
   * (ezquill T:1014): changing a world's people needs owner or editor on the
   * WORLD, never only a campaign role; attaching or detaching a world is the
   * campaign owner's. Not FORBIDDEN_SCOPE: re-granting the connection cannot
   * help, only the owner can. `needs` says which ("world_editor" or
   * "campaign_owner"), `role` what the person has.
   */
  ROLE_REQUIRED: 'ROLE_REQUIRED',
  /**
   * A detach the API refused because the campaign still uses the world's
   * entries (its 409 `details.inUse`). Not STALE_CONTENT, which the generic
   * 409 mapping would say: nothing changed under anyone. `inUse` names each
   * entry and the scenes it is in; unlink those (or make campaign copies) first.
   */
  WORLD_IN_USE: 'WORLD_IN_USE',
  /**
   * A seat's sheet changed since it was read (the API's 409 on
   * `ifSheetVersion`, ezquill E:77). Its own code, never STALE_CONTENT: it is
   * not prose, and the fix is to read the SEAT again. The detail carries the
   * current `sheetVersion`. Never retried by the connector: the other write
   * may have been damage or a spent slot, and replaying over it undoes it.
   */
  STALE_SHEET: 'STALE_SHEET',
  /**
   * A sheet write refused before it was sent: a field `readSheet` would not
   * keep as given (detail.fields holds what it would read instead), a problem
   * the package's `editProblems` / `levelUpProblems` names (detail.problems),
   * or a rules ref that resolves to nothing (detail.unknownRefs). Nothing was
   * written.
   */
  INVALID_SHEET: 'INVALID_SHEET',
  /** Anything the API refused that does not fit above. */
  REQUEST_FAILED: 'REQUEST_FAILED',
};

export class ToolError extends Error {
  /**
   * @param {string} code one of Code
   * @param {string} message for a person reading the transcript
   * @param {object} [detail] extra fields an agent may use
   */
  constructor(code, message, detail = {}) {
    super(message);
    this.name = 'ToolError';
    this.code = code;
    this.detail = detail;
  }

  /** The shape a tool result carries, so the code survives serialisation. */
  toResult() {
    return { error: this.code, message: this.message, ...this.detail };
  }
}

/**
 * Map an API status onto a code.
 *
 * 403 is deliberately distinguished from 401. A connection that was never
 * granted a scope cannot be fixed by signing in again, and sending somebody
 * through a sign-in that cannot help is worse than saying nothing.
 */
export function codeForStatus(status) {
  if (status === 401) return Code.NOT_AUTHENTICATED;
  if (status === 403) return Code.FORBIDDEN_SCOPE;
  if (status === 404) return Code.NOT_FOUND;
  if (status === 409) return Code.STALE_CONTENT;
  if (status === 429) return Code.RATE_LIMITED;
  if (status === 503) return Code.SEARCH_UNAVAILABLE;
  return Code.REQUEST_FAILED;
}

/**
 * Run a production tool, and say plainly when it failed because the project is
 * a script with digital content creation switched off (ezquill epic #48).
 *
 * The API's own refusal is accurate but about the wrong thing — "a shot is not
 * a produced level" — since with production off a script has no shot level at
 * all. Only a 400 is checked, and only by reading the project then, so a
 * working call costs nothing extra.
 */
export async function explainProductionOff(projectId, run, read) {
  try {
    return await run();
  } catch (err) {
    if (err?.detail?.status !== 400 || !projectId) throw err;
    let project;
    try {
      project = await read(`/projects/${projectId}`);
    } catch {
      throw err;
    }
    if (project?.writingType === 'script' && !project.production) {
      throw new ToolError(
        Code.PRODUCTION_OFF,
        `"${project.title}" is a script with digital content creation switched off, so it has no ` +
          'shots, takes or compiled prompts. The writer can switch it on in the project\'s settings ' +
          '(Pro and up); nothing is deleted while it is off.',
        { projectId }
      );
    }
    throw err;
  }
}
