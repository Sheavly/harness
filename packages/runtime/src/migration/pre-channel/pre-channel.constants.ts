/**
 * How many entries one channel may stamp at one stream `seq`: the width of an order slot. A stream
 * entry becomes a handful of entries in one channel, and the entries a run of text or a settled
 * turn flushes at once are bounded far under this (`MAX_PENDING_STARTS`, the text of one event), so
 * a channel that needs more is a failure (`order_overflow`), never a repeated stamp.
 */
export const ORDER_SLOT = 4_096;

/**
 * The highest `order` the builders may stamp. It is half of the safe integers, so a conversation
 * that continues past the migration (it goes on one past the highest stamp of every channel) has
 * as many numbers left as the migration used and more.
 */
export const ORDER_CEILING = Number.MAX_SAFE_INTEGER / 2;

/** The most characters of a prompt a plan keeps for one run: what an entry of a channel carries. */
export const MAX_RUN_TEXT_CHARS = 20_000;

/** The most labels the tally of skipped entries keeps, `(other)` included. */
export const MAX_SKIPPED_LABELS = 20;

/** The label of the skipped entries that have none of their own: the store's and the tally's. */
export const OTHER_SKIPPED_LABEL = '(other)';

/**
 * The events a run that no prompt started begins with: the loop tells a woken agent of the tasks
 * that ended, or of a message sent to it, before anything else. The stream has no entry that says
 * why a run started, so a run that names no message and begins with one of these is a wake, never
 * a prompt.
 */
export const WAKE_DELIVERY_EVENTS: readonly string[] = ['task_completed', 'message_received'];

/**
 * The problems that make the migrated transcript wrong: the set must not be created. A builder that
 * finds one ends the channel's entries with a `PreChannelError`, so the store refuses the set.
 */
export const FAILURE_PROBLEMS = [
  /** The stream cannot be read: an entry is damaged, or the store failed. */
  'stream_unreadable',
  /** The history cannot be read. */
  'history_unreadable',
  /** A child names a position of its parent's channel that the parent's new log does not have. */
  'spawn_unmapped',
  /** The stamps do not fit under `ORDER_CEILING`, or a channel needs more than `ORDER_SLOT` at one `seq`. */
  'order_overflow',
  /** A channel's entries are not what the plan expected: a count, a first or last entry, a cursor. */
  'channel_mismatch',
  /** An agent channel could not be transformed: the earlier form the builder made is not readable. */
  'channel_unreadable',
  /** A channel the plan has was not read to its end. */
  'incomplete',
  /** An existing agent channel fits two sessions, or two channels of a session cannot be ordered: no tree is guessed. */
  'ambiguous_channels',
] as const;

/** The problems that only leave something optional out: the set is still right. */
export const WARNING_PROBLEMS = [
  /** A prompt whose text cannot be told from the history for certain: the run says no prompt. */
  'unjoined_prompt',
  /** A run with no message id that no history message can be joined to: it has no start entry. */
  'unmarked_run',
  /** A session that never carried a snapshot of itself, given a node from what is known. */
  'session_without_info',
  /** A launched task whose node the stream does not say, so its item names no node. */
  'task_node_unmapped',
  /** Entries the transform leaves out of a channel because they cannot be placed. */
  'dropped_entries',
  /** Stream entries the store left out because they are events the schema no longer knows. */
  'skipped_entries',
  /** Agent channels of a conversation that already had them that the tree could not read: left as they are, not on the tree. */
  'channels_unmatched',
] as const;
