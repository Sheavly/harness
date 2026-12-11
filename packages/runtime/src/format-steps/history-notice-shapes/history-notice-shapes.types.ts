/**
 * What one line of a history is, for the step: `current` (nothing to change), `damaged` (a line that
 * could be a notice and is not JSON, or is JSON that is not a record) or `old`, with the text it
 * becomes.
 */
export type LineState =
  { state: 'current' } | { state: 'damaged' } | { state: 'old'; rewritten: string };

/**
 * What a history file is: with no old line, with at least one and no damaged one, or damaged (a
 * damaged line, or a file that is a link: either way the step leaves it alone). A last line with no
 * newline is a write cut off, not a record, and is not looked at.
 */
export type FileState = 'current' | 'old' | 'damaged';

/**
 * What a run did to one history, for its `verify`: how many lines it had (those with a newline), and
 * whether the run made the file's backup. A backup that was already there is older than the file
 * the run read and is not compared with.
 */
export type RewriteRecord = { lines: number; backupCreated: boolean };

/** What the conversation's histories are: the files with an old line, and whether any is damaged. */
export type HistoriesScan = { old: string[]; damaged: boolean };
