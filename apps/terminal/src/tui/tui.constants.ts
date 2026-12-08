/**
 * The columns everything the harness says is drawn in from the left: the conversation (the user's
 * `›` message and the agent's words) is at column 0. A look and a list are cut to the width less this.
 */
export const HARNESS_INDENT_COLUMNS = 2;

/** The columns a harness line that wraps hangs in from where its text starts. */
export const HARNESS_HANG_COLUMNS = 2;

/** A second Ctrl+C within this long of the first, with nothing running, quits. */
export const QUIT_WINDOW_MS = 1500;

/** The most lines of a message the user sent that the conversation echoes. */
export const ECHO_MAX_LINES = 12;

/** The most queued messages the footer shows, one row each; the rest is counted (`… N more`). */
export const QUEUE_SHOWN_ROWS = 3;

/** The longest a queued message is kept on its row before the width cuts it: it is one line, then cut to fit. */
export const QUEUE_LINE_MAX = 200;

/** The columns a wrapped line of an approval's reason is indented: two more than the reason itself. */
export const REASON_HANG = 4;

/** Characters that change how a shell line is split into words, or what a word means. */
export const SPLITTING_CHARACTERS = /['"`\\$(){};&|<>*?[~#]/;

/** The longest a running step's description is before the indicator cuts it. */
export const RUNNING_TOOL_MAX = 40;
