/** Ctrl+C under `npx tsx` reaches node twice; a second SIGINT this soon is the same keypress. */
export const SAME_KEYPRESS_MS = 500;

/** The longest a one-line summary of a message is before it is cut with an ellipsis. */
export const FIRST_LINE_MAX = 100;

/**
 * The most items of one run the chat tracks at a time (open messages, tools running, items done and
 * remembered): a server that never ends a run, or that starts items it never completes, cannot grow
 * what the chat holds or the work it does for each frame without bound. An item past it is drawn
 * from its completed item when that comes.
 */
export const MAX_TRACKED_ITEMS = 1000;
