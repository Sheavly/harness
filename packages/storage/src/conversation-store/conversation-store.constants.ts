/** The folder under a workspace's folder that holds its conversations, one folder each. */
export const CONVERSATIONS_FOLDER = 'conversations';

/** A conversation's index entry, inside its folder. */
export const INDEX_FILE = 'index.json';

/** The stream a conversation stored before the channels, one entry per line, in `seq` order: read only. */
export const STREAM_FILE = 'stream.jsonl';

/**
 * The known event types whose invalid entries the migration of a stream skips: a `harness_notice`
 * is telemetry for a UI and leaves no state, and notices of an older shape no longer fit the
 * schema. An event of a type the schema does not know is skipped too, whatever the type.
 */
export const SKIPPED_WHEN_INVALID_EVENT_TYPES: readonly string[] = ['harness_notice'];

/**
 * What an event type must look like to name a skipped entry to the migration: a schema
 * identifier. It bounds what a damaged or hostile stream can put into a report.
 */
export const SKIPPED_LABEL_PATTERN = /^[a-z0-9_-]{1,48}$/u;

/** The label of a skipped entry whose event type is not a plain identifier. */
export const OTHER_SKIPPED_LABEL = '(other)';

/**
 * A conversation's log, one `LogEntry` per line: the failures of its runs (`failureEntry`) and what
 * the backend logs about the conversation (`jq` reads it).
 */
export const LOG_FILE = 'log.jsonl';

/** The events the conversation log records from a run's events; the backend's own are its constants'. */
export const LOG_EVENT = {
  RUN_FAILED: 'run.failed',
  HOOK_FAILED: 'hook.failed',
  TOOL_FAILED: 'tool.failed',
} as const;

/** @public Read as text by the log-event catalogue suite, never imported. */
export const LOG_EVENT_MEANING = {
  RUN_FAILED:
    'A model run failed: the run published run_failed (fields: sessionId, messageId, modelId, the error text and its captured details).',
  HOOK_FAILED:
    'A hook handler threw during a run, which went on: the run published hook_failed (fields: sessionId, messageId, modelId, hook, handler, the error text).',
  TOOL_FAILED:
    'A tool call ended with an error result: the run published it (fields: sessionId, messageId, modelId, toolCallId, toolName, the error text, never the input).',
} satisfies Record<keyof typeof LOG_EVENT, string>;

/** The main session's durable history log, one record per line, in `seq` order. */
export const HISTORY_LOG_FILE = 'history.jsonl';

/**
 * The oldest form of the main session's history: one file holding an array of messages, written
 * whole each time, with no `seq` and, for most messages, no id. A conversation that has it and no
 * `history.jsonl` is read for its user messages only, for the migration to channels.
 */
export const LEGACY_HISTORY_FILE = 'history.json';

/**
 * The most a `history.json` may be for the migration to read it: 256 MiB. The oldest form is a
 * whole-file array read into memory, as text and then as a tree, so a bound keeps a damaged or
 * foreign file from exhausting it. The real files of that form are a few MiB, so this is far past
 * a long conversation; a bigger file is refused and left as it is.
 */
export const MAX_LEGACY_HISTORY_BYTES = 256 * 1024 * 1024;

/** A sub-agent's durable history log is `agents/<session-id>.history.jsonl`. */
export const AGENT_HISTORY_LOG_SUFFIX = '.history.jsonl';

/** Where the conversation's agents work from, shared by the main session and its sub-agents. */
export const SHELL_FILE = 'shell.json';

/** The folder in a conversation's folder that holds its complete command output logs. */
export const OUTPUTS_FOLDER = 'outputs';

/** The folder in a conversation's folder that holds the bytes of its attachments. */
export const ATTACHMENTS_FOLDER = 'attachments';

/** The lines queued behind a running prompt: outside history, kept across a restart. */
export const QUEUE_FILE = 'queue.json';

/** The folder in a conversation's folder that holds each sub-agent's history. */
export const AGENTS_FOLDER = 'agents';

/** The folder in a conversation's folder that holds each channel's log, `<channel>.jsonl`. */
export const CHANNELS_FOLDER = 'channels';

/** A channel's log is `channels/<channel>.jsonl`: an entry a line, in the channel's own order. */
export const CHANNEL_LOG_SUFFIX = '.jsonl';

/**
 * The folder in a conversation's folder, beside `channels`, that keeps the original logs of the
 * channels a migration replaced: `channels.before-items/<channel>.jsonl`. It is not the channels'
 * folder, so no channel limit counts it and `channels()` does not list it; it goes with the
 * conversation.
 */
export const CHANNEL_ORIGINALS_FOLDER = 'channels.before-items';

/**
 * Where a new channel set is written, beside `channels`, before one rename makes it the channels:
 * `channels.importing/<channel>.jsonl`. It is only ever staging: one found by a later run is
 * removed unread, and no limit counts it and `channels()` does not list it.
 */
export const CHANNEL_STAGING_FOLDER = 'channels.importing';

/**
 * Where the one log `addChannel` adds is written, beside `channels`, before it is linked into
 * place: `channels.adding/<channel>.jsonl`. It is the add's own name, apart from
 * `CHANNEL_STAGING_FOLDER`, so an add never clears what a cut channel set left and a set never
 * clears an add's; each run clears only its own. No limit counts it and `channels()` does not list it.
 */
export const CHANNEL_ADDING_FOLDER = 'channels.adding';

/**
 * What a migration of the channels leaves in the conversation's folder while it runs, and removes
 * last: which channels it replaces. A conversation found with it was cut short and is redone.
 */
export const CHANNEL_MIGRATION_FILE = 'channels.migrating.json';

/**
 * What a migration of the channels remembers in the conversation's folder between opens: the agent
 * channels it could not read, or why the whole migration failed, each with the size and
 * modification time of the logs at that moment. It is a hint, never the record of the data, and not
 * part of the marker: a missing, damaged or oversized one is as good as none, and the channels are
 * read to find out. It goes with the conversation.
 */
export const CHANNEL_UNREADABLE_FILE = 'channels.unreadable.json';

/** The longest reason a failure record keeps: a store's reason or an error's name. */
export const MAX_FAILURE_REASON_CHARS = 128;

/**
 * The most channels a marker may name: four times the default channel limit of a conversation
 * (`DEFAULT_CHANNEL_LIMITS.conversationChannels`), so a marker of an app that raised its limit is
 * still read. A longer list is not a marker the store wrote.
 */
export const MAX_MARKER_CHANNELS = 20_000;

/** How many channel files are stat'ed at once: a conversation may hold thousands, and each stat is a syscall. */
export const STAT_CONCURRENCY = 32;

/**
 * The most a marker file may be to be read: 1 MiB. A node id is at most 128 characters and a real
 * one about 40, so a marker of 5,000 channels is about 250 KiB; a bigger file, or one that is not
 * a regular file, is refused and left where it is, never read into memory or followed.
 */
export const MAX_MARKER_BYTES = 1024 * 1024;

/**
 * A new log is written to `channels/<channel>.replace` before it is renamed to its place. It does
 * not end in `.jsonl`, so no limit counts it and `channels()` does not list it.
 */
export const CHANNEL_TEMP_SUFFIX = '.replace';

/** What a channel that refused an entry for a limit leaves beside its log: `<channel>.full`. */
export const CHANNEL_FULL_SUFFIX = '.full';

/**
 * What a conversation's channels may hold unless the app says otherwise: 4 GiB for one channel,
 * 32 GiB for all of them, and 5,000 channels. A conversation used for weeks keeps its whole story in
 * its main agent's channel, and light turns measure about 10 KiB of channel each while a turn that
 * reads files and runs commands is several times that, so 128 MiB lasts a week or two of heavy use;
 * 4 GiB lasts months. A channel past a limit still refuses every later entry (it fails closed), and
 * what to drop from the oldest end is retention, not a limit.
 */
export const DEFAULT_CHANNEL_LIMITS = {
  channelBytes: 4 * 1024 * 1024 * 1024,
  conversationBytes: 32 * 1024 * 1024 * 1024,
  conversationChannels: 5000,
} as const;

/**
 * How many entries lie between two offsets a channel remembers: it keeps where every 1,024th line
 * starts, so a read from a cursor or a tail begins at most this many lines before the one it wants,
 * and the index of a channel of a million entries is a thousand numbers.
 */
export const CHANNEL_INDEX_EVERY = 1024;

/**
 * What a channel keeps beside its log so a process that reads it later need not read all of it:
 * `<channel>.idx`, where its lines start, every `CHANNEL_INDEX_EVERY`th. It is a cache the log can
 * always rebuild, never the record.
 */
export const CHANNEL_INDEX_SUFFIX = '.idx';

/**
 * The most an index file may be for a channel to read it: 8 MiB is a channel of about a billion
 * entries, far past what a channel may hold, so a bigger file is not an index the store wrote and is
 * not read into memory.
 */
export const MAX_CHANNEL_INDEX_BYTES = 8 * 1024 * 1024;
