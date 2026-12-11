/** The step's name in reports and logs: never changed. */
export const HISTORY_NOTICE_SHAPES_NAME = 'history-notice-shapes';

/** The main session's history log as the step names it: a frozen copy, so a rename elsewhere does not move it. */
export const MAIN_HISTORY_NAME = 'history.jsonl';

/** The folder of a conversation that holds each sub-agent's history. */
export const AGENTS_FOLDER_NAME = 'agents';

/** A sub-agent's history is `agents/<session>.history.jsonl`. */
export const AGENT_HISTORY_SUFFIX = '.history.jsonl';

/**
 * What a rewritten history's original is kept as, beside it: `<history>.before-5`, the bytes the
 * file had before the step, as a second name of the same file. It is not removed by the step, and
 * a name that ends so is never read as a history.
 */
export const BACKUP_SUFFIX = '.before-5';

/**
 * The text a line of a history holds when it is a notice: the key `notice` of the entry. A line
 * without it is a notice no longer than any other line, and is passed over unread, so the scan of a
 * large history parses the few lines that could be one.
 */
export const NOTICE_KEY_MARK = '"notice"';

/** The key an old task snapshot did not have, and the kind it is read as: a command's. */
export const TASK_KIND_KEY = 'kind';
export const TASK_KIND = 'task';
