/** The most nodes the `nodes` tool lists; the rest are counted, never silently dropped. */
export const MAX_LISTED_NODES = 40;

/** How far below the caller `nodes` may look: its own children, theirs, and so on. */
export const MAX_NODE_DEPTH = 5;

/** What `nodes` lists when it is given no depth: the nodes the caller started itself. */
export const DEFAULT_NODE_DEPTH = 1;

/** The longest title, status, command or error shown on a line, cut with a marker. */
export const MAX_FIELD_CHARS = 240;

/** The longest first line of a report shown beside an idle node in the listing. */
export const MAX_LISTED_REPORT_CHARS = 160;

/** The most of a node's report `inspect` shows; the whole is in the task's own report. */
export const MAX_INSPECT_REPORT_CHARS = 4000;

/** The most of the end of a node's output `inspect` shows; `output_ref` reads the rest. */
export const MAX_INSPECT_OUTPUT_CHARS = 2000;

/** Milliseconds in a minute, for the `active_within_minutes` input. */
export const MS_PER_MINUTE = 60_000;
