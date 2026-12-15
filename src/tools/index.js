/**
 * Every tool this server has, in one list.
 *
 * The ORDER is the order a client shows them, so it runs roughly the way a
 * writer would work: find the project, understand it, search it, then read.
 */
import { tools as projects } from './projects.js';
import { tools as search } from './search.js';
import { tools as outline } from './outline.js';
import { tools as storyWorld } from './story-world.js';
import { tools as worlds } from './worlds.js';
import { tools as timeline } from './timeline.js';
import { tools as production } from './production.js';
import { tools as feedback } from './feedback.js';
import { tools as style } from './style.js';
import { tools as journal } from './journal.js';
import { tools as reader } from './reader.js';
import { tools as storyThreads } from './story-threads.js';
import { tools as party } from './party.js';
import { tools as dictionary } from './dictionary.js';
import { tools as rules } from './rules.js';
import { tools as writeProjects } from './write-projects.js';
import { tools as writeOutline } from './write-outline.js';
import { tools as writeDraft } from './write-draft.js';
import { tools as writeStoryboard } from './write-storyboard.js';
import { tools as writeComic } from './write-comic.js';
import { tools as writeStoryWorld } from './write-story-world.js';
import { tools as writeWorlds } from './write-worlds.js';
import { tools as writeTimeline } from './write-timeline.js';
import { tools as writeProduction } from './write-production.js';
import { tools as writeFeedback } from './write-feedback.js';
import { tools as writeJournal } from './write-journal.js';
import { tools as writeReader } from './write-reader.js';
import { tools as writeStoryThreads } from './write-story-threads.js';
import { tools as writeParty } from './write-party.js';
import { tools as auth } from './auth.js';

export const TOOLS = [
  ...projects,
  ...search,
  ...outline,
  ...storyWorld,
  // Worlds (ezquill E:76): settings campaigns share, beside the story world
  // they feed into.
  ...worlds,
  ...timeline,
  // A shortform show's production: what was made from the shots, and the
  // prompt for the next one (ezquill epic #38).
  ...production,
  ...feedback,
  // The style check's notes (ezquill E:96, T:1166): notes on the prose, like
  // the collaborators' comments beside them, and never edits.
  ...style,
  // A campaign's Journal (ezquill T:994): what the players were told, as the
  // DM sees it.
  ...journal,
  // A simulated first reader's report (ezquill epic #70): reactions, beside
  // the collaborators' comments rather than among the manuscript reads.
  ...reader,
  // Story threads and their map (ezquill epic #71): derived by the API, read
  // here as the writer's own map reads them.
  ...storyThreads,
  // A campaign's Party (ezquill E:77): seated characters and their sheets,
  // every number derived by the shared rules package.
  ...party,
  // Last among the reads: the dictionary is reference, not the manuscript —
  // something an agent reaches for mid-draft, not where it starts.
  ...dictionary,
  // The 5e-compatible rules reference (ezquill T:1015): reference too, the
  // dictionary's counterpart for a GM's rules question.
  ...rules,
  // Writes after reads, because that is the order the work happens in: an
  // agent that changes a manuscript it has not read is the thing this surface
  // is shaped to discourage.
  // Creating a project first among the writes: it is the one that makes the
  // others possible for somebody who has nothing yet.
  ...writeProjects,
  ...writeOutline,
  ...writeDraft,
  // A story's frames (ezquill epic #56), beside the prose they picture.
  ...writeStoryboard,
  // A comic's panels and their lettering (ezquill epic #57), beside the frames
  // they are built on.
  ...writeComic,
  ...writeStoryWorld,
  ...writeWorlds,
  ...writeTimeline,
  ...writeProduction,
  ...writeFeedback,
  // Proposing a reveal: stored unshown, for the DM to confirm in ezQuill.
  ...writeJournal,
  // Driving a first reader: ezQuill's (spends credits) or the agent's own.
  ...writeReader,
  // Story threads: proposals the writer accepts in ezQuill, and the one tool
  // that decides them for the writer when asked.
  ...writeStoryThreads,
  // The Party, as its game master: characters, seats, hit points, choices.
  ...writeParty,
  // Last: signing in is not what the surface is FOR, and a client that shows
  // tools in order should lead with the manuscript.
  ...auth,
];
