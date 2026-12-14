/** What the tool prints when it is called with the wrong arguments. */
export const CENSUS_USAGE =
  'Usage: format-census <home, workspace folder or conversations folder> [--json]';

/** A conversation whose newest file is younger than this is counted as live (counted, not judged). */
export const LIVE_WINDOW_MS = 10 * 60 * 1000;

/** How many ids of stuck or unreadable conversations the report lists, each. */
export const MAX_LISTED_IDS = 20;

/**
 * How many bytes at each end of a channel log are looked at for its first and its last line: an
 * entry is at most 65,536 characters, so four bytes a character is far past one line.
 */
export const LINE_WINDOW_BYTES = 262_144;

/** The longest line the census's own channel reader takes before it calls the log damaged. */
export const MAX_CHANNEL_LINE_BYTES = 1024 * 1024;

/** The one folder of a conversation's kind: where a workspace keeps its conversations. */
export const CONVERSATIONS_FOLDER_NAME = 'conversations';

/** The folder of a home that holds one folder per profile. */
export const PROFILES_FOLDER_NAME = 'profiles';

/** The folder of a profile that holds one folder per workspace. */
export const WORKSPACES_FOLDER_NAME = 'workspaces';

/** The names in a conversation's folder that the census looks at itself. */
export const STREAM_NAME = 'stream.jsonl';
export const AGENTS_NAME = 'agents';
export const CHANNELS_NAME = 'channels';
export const TREE_LOG_NAME = 'channels/tree.jsonl';
export const CHANNEL_LOG_SUFFIX_NAME = '.jsonl';

/**
 * The shipped steps that read only files no earlier step writes (the index step reads `index.json`,
 * the history step the histories; the steps before them write channels), so their check can be asked
 * about the files as they are even when an earlier step is still to run. A test pins that the chain
 * still holds them. Every other step after one that is to run cannot be judged read only: it would
 * read what that step makes. A step that is not named here is never taken to have its input.
 */
export const STEPS_READING_OWN_FILES: readonly string[] = ['index-effort', 'history-notice-shapes'];

/**
 * What a read-only look cannot tell, said with every report so that "stuck: 0" is never read as
 * proof: the run of a step that applies and the check of its result (a step may still fail when it
 * is run), a step after one that is still to run (counted as `unjudged`), what only the process
 * that serves the home knows (a conversation let through un-upgraded stays at its version until
 * restart), and the failure of the index step, which is optional: it leaves the old index at
 * version 3 and the conversation opens as it is.
 */
export const NOT_CHECKED: readonly string[] = [
  'the run of a step and the check of its result',
  'steps after one that is still to run, except the index and history steps',
  'a conversation let through in a running process, which stays at its version until restart',
  'a failure of the optional index step, which leaves version 3',
];
