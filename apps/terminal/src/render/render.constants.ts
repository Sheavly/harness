/** Ctrl+C under `npx tsx` reaches node twice; a second SIGINT this soon is the same keypress. */
export const SAME_KEYPRESS_MS = 500;

/** The width a look cuts a step's output rows to when it is not told the terminal's. */
export const DEFAULT_LOOK_COLUMNS = 80;

/** The columns a step result's marks take (`  ⎿ ✓ `), so a wrapped row hangs under its text. */
export const RESULT_HANG = 6;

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

/** The longest an extension node's kind, title and status are drawn, escaped, on its one row. */
export const EXTENSION_NODE_FIELD_MAX = 80;

/** The longest the preview of an extension node's `text` is drawn, escaped, on its one row. */
export const EXTENSION_NODE_PREVIEW_MAX = 120;

/**
 * The most items of one run the chat tracks at a time (open messages, tools running, items done and
 * remembered): a server that never ends a run, or that starts items it never completes, cannot grow
 * what the chat holds or the work it does for each frame without bound. An item past it is drawn
 * from its completed item when that comes.
 */
export const MAX_TRACKED_ITEMS = 1000;

/** The most characters of a model's name a sub-agent's card shows; a longer name is cut. */
export const MAX_CARD_MODEL_CHARS = 40;

/** The most causes of a failure that are followed to say it: a longer chain is not shown past it. */
export const MAX_FAILURE_CAUSES = 8;

/** The depth of a sub-agent the main agent (depth 1) started: the only one whose launching call the chat sees. */
export const DIRECT_SUB_AGENT_DEPTH = 2;
