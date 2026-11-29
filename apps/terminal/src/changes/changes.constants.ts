/** What `/changes` says before any file has changed. */
export const NO_CHANGES_TEXT = 'No file changes in this chat yet.';

/**
 * How many characters of file text (`before` plus `after`) the change log keeps across edits.
 * JavaScript strings take one or two bytes a character, so 8 million is at most about 16 MB: room for a long
 * session of ordinary edits, while a session editing large files cannot grow the terminal without
 * bound. Past it the oldest edits lose their text; the newest keeps its own even if it alone is
 * over the budget.
 */
export const MAX_KEPT_CHANGE_TEXT_CHARS = 8_000_000;

/** What stands where the diff of a change whose text was dropped would be. */
export const TEXT_NOT_KEPT_TEXT = 'text no longer kept';
