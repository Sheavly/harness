/** Ctrl+C under `npx tsx` reaches node twice; a second SIGINT this soon is the same keypress. */
export const SAME_KEYPRESS_MS = 500;

/** The longest a one-line summary of a message is before it is cut with an ellipsis. */
export const FIRST_LINE_MAX = 100;

/**
 * The longest a shell command is shown on its one line: the same 300 as a tool's title
 * (`MAX_ITEM_DESCRIPTION_CHARS`), so a command (a heredoc collapsed to one line) is no longer than
 * the line it sits on. The command itself is only cut in what is drawn.
 */
export const COMMAND_LINE_MAX = 300;

/** The longest a tool's name is shown: no tool has a longer one, so only a hostile name is cut. */
export const TOOL_NAME_LINE_MAX = 100;

/**
 * The most items of one run the chat tracks at a time (open messages, tools running, items done and
 * remembered): a server that never ends a run, or that starts items it never completes, cannot grow
 * what the chat holds or the work it does for each frame without bound. An item past it is drawn
 * from its completed item when that comes.
 */
export const MAX_TRACKED_ITEMS = 1000;
