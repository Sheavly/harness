/** The service name on every entry the backend writes. */
export const LOG_SERVICE = 'backend';

/** Every event the backend logs: lowercase `<area>.<what_happened>`. One per place an error ends. */
export const LOG_EVENT = {
  API_REQUEST_FAILED: 'api.request_failed',
  PROMPT_FAILED: 'prompt.failed',
  WAKE_RUN_FAILED: 'conversation.wake_run_failed',
  EXTENSION_PROBLEM: 'extension.problem',
  FILE_READS_PROBLEM: 'file_reads.problem',
  WORKING_ROOT_FAILED: 'working_root.read_failed',
  SCRATCH_PRUNE_FAILED: 'scratch.prune_failed',
  WORKER_TERMINATE_FAILED: 'worker_pool.terminate_failed',
  STORED_CHANNELS_PROBLEM: 'conversation.stored_channels_problem',
  MIGRATING_PRE_CHANNEL: 'conversation.migrating_pre_channel',
  PRE_CHANNEL_MIGRATED: 'conversation.pre_channel_migrated',
  FAILURE_LOG_FAILED: 'conversation.failure_log_failed',
  FORMAT_UPGRADED: 'conversation.format_upgraded',
  FORMAT_REFUSED: 'conversation.format_refused',
  FORMAT_STEP_SKIPPED: 'conversation.format_step_skipped',
} as const;

/** @public Read as text by the log-event catalogue suite, never imported. */
export const LOG_EVENT_MEANING = {
  API_REQUEST_FAILED:
    'A request failed in a way the API answers as internal: the client was told only that, and this entry has the error with its stack and cause chain (fields: route, status, code, conversationId when the route has one).',
  PROMPT_FAILED:
    'A prompt the conversation ran itself, one submitted or queued, failed with nobody awaiting it; clients see the session go idle as failed (fields: conversationId, error).',
  WAKE_RUN_FAILED:
    'A run the conversation started by itself for finished background work failed, with no caller to throw to (fields: conversationId, error).',
  EXTENSION_PROBLEM:
    'An extension failed to activate or deactivate while the run went on without it (fields: conversationId, error).',
  FILE_READS_PROBLEM:
    'The conversation could not restore or keep the file reads that tell which files the agent has seen (fields: conversationId, error).',
  WORKING_ROOT_FAILED:
    'The conversation could not read its working root for the header a UI shows (fields: conversationId, error).',
  SCRATCH_PRUNE_FAILED:
    'Removing stale entries from the shared scratch folder at startup failed; the server started anyway (fields: error).',
  WORKER_TERMINATE_FAILED:
    'Stopping a worker thread of the shared pool (a PDF or workbook read) failed; the read it belonged to ended as it would have and the pool went on (fields: error).',
  STORED_CHANNELS_PROBLEM:
    'Reopening a stored conversation found its agent channels not migrated to the item form: the migration failed or was not tried again because nothing changed, or channels could not be read or were not read again (fields: conversationId, code the kind of problem, reason a store reason or an error name for a failure, channels at most a few node ids, count how many); never a message, a path or stored text. A conversation stored before the channel layout that could not be given its channels is the same event with code `pre_channel_failed` (fields: reason the closed reason, then the problems the builders had counted as kind:count pairs, durationMs). A reopen restored from the channels that could not put back every sub-agent or read the channel of every session is the same event with code `restore_gaps` (fields: reason lost_sessions:N,facts_unknown:M); counts only. A reopen that could not read the stored history of a sub-agent that completed owing its report is the same event with code `agent_report_lost` (the history proved damaged: a notice saying the report is lost was written) or `agent_report_owed` (the read failed and proved nothing: no notice was written, and the next reopen tries again), each with fields conversationId and sessionId, the sub-agent; never what its history held. A storage failure the conversation could not publish as a `storage_failed` event is the same event with code `announce_failed` (fields: conversationId); the failure itself is not logged.',
  MIGRATING_PRE_CHANNEL:
    'A reopen began giving a conversation stored before the channel layout its channels; a long one can take minutes, and this line is written before the work starts (fields: conversationId).',
  PRE_CHANNEL_MIGRATED:
    'A reopen gave a conversation stored before the channel layout its channels (fields: conversationId, count how many channels were created, durationMs, code the counts the builders found as kind:count pairs: window_joined, unjoined_prompts, lost_nodes and each warning); counts only, never stored text.',
  FAILURE_LOG_FAILED:
    'The failure of a run (run_failed, hook_failed or a tool error) could not be written to the log.jsonl of the conversation; the run went on, and this is told once for the conversation, with a closed code (fields: conversationId, code write_failed), never the entry or the error text.',
  FORMAT_UPGRADED:
    'A stored conversation was brought to the stored form this program reads, step by step, before it was first read or written (fields: conversationId, fromVersion and toVersion the format versions it had and has, count how many steps ran, durationMs); counts only, never stored text.',
  FORMAT_REFUSED:
    'A stored conversation was not opened because of the form it is stored in, and nothing of it was changed, so this is told in the server log, not in a log of the conversation: its version is newer than this program reads, its format.json cannot be read, or an upgrade step failed or failed its check (fields: conversationId, reason the closed reason newer_version, unreadable_version_file, upgrade_failed or step_check_failed); never a path or stored text.',
  FORMAT_STEP_SKIPPED:
    'An optional upgrade step failed (a folder it could not write, a full disk) and the conversation was opened as it is, still in the older form, which stays readable; the step is asked again when the files change or after a while, and this is told once for the conversation, in the server log (fields: conversationId, code the step name, fromVersion the format version it stays at); never a path or stored text.',
} satisfies Record<keyof typeof LOG_EVENT, string>;
