/** The stream a conversation stored before the channels, one entry per line, in `seq` order: read only. */
export const STREAM_FILE = 'stream.jsonl';

/** The main session's durable history log, one record per line, in `seq` order. */
export const HISTORY_LOG_FILE = 'history.jsonl';

/**
 * The oldest form of the main session's history: one file holding an array of messages, written
 * whole each time, with no `seq` and, for most messages, no id. A conversation that has it and no
 * `history.jsonl` is read for its user messages only, for the migration to channels.
 */
export const LEGACY_HISTORY_FILE = 'history.json';

/**
 * The most lines of a `history.json` may add up to for the migration to read it: 256 MiB. In
 * practice the bound is lower for the usual file: the oldest form is written compact, as ONE line,
 * and the port's line reader refuses a line past its own cap (32 MiB), so a single-line file over
 * 32 MiB is refused as damaged (the earlier reader, which read the file whole, took one up to
 * 256 MiB). This 256 MiB only bounds a file written over several lines. The file is held as the
 * lines read, then joined into one text, then parsed into a tree: three to four copies of it at
 * once, so up to about 128 MiB of memory for a 32 MiB file. The real files of that form are a few
 * MiB; a bigger one is refused and left as it is.
 */
export const MAX_LEGACY_HISTORY_BYTES = 256 * 1024 * 1024;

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
