// @deprecated The old stream form exists only for conversations stored before channels; it is
// removed together with the old stream types. (A plain comment, not a doc comment: with the tag in
// a doc comment, every use of the constant would be a lint error.)

/** A conversation folder's stream: one entry per line (`@sheavly/storage`'s `STREAM_FILE`). */
export const CONVERSATION_STREAM_FILE = 'stream.jsonl';

/**
 * Why a workbook run's old stream cannot be turned into channels, besides the reasons the builder
 * gives itself (`FailureProblem`). A closed list: a reason is a label, never a path or a text.
 */
export const RUN_CONVERSION_REASONS = [
  /** The run has no `sessions.sse`: there is nothing to convert. */
  'no_stream',
  /** `sessions.sse` holds a frame that is not an entry of the old stream. */
  'stream_unreadable',
  /** The run has no `messages.json`: its prompts are not known. */
  'messages_missing',
  /** `messages.json` is not JSON or not a saved conversation. */
  'messages_unreadable',
  /** The run's name is not a saved run of the workbook. */
  'unknown_run',
  /** The run's folder is a link or not a folder: nothing is read or written through it. */
  'not_a_run_folder',
  /** `sessions.sse` or `messages.json` is larger than `migrate` reads (`MIGRATE_MAX_FILE_BYTES`). */
  'too_large',
  /** Anything else: a bug, not a property of the run. */
  'unexpected',
] as const;

/**
 * What stands in for the conversation's own model and effort, which a run does not keep (`run.json`
 * names the model, not its id): the builder uses them only for a session that never carried a
 * snapshot of itself.
 */
export const RUN_FALLBACK_MODEL_ID = '00000000-0000-4000-8000-000000000000';
export const RUN_FALLBACK_TITLE = 'workbook run';
