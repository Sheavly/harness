/**
 * What stands before a line of code (and after the line number of a file read): plain spaces,
 * so text copied from the terminal carries no frame glyph.
 */
export const FENCE_GAP = '  ';

/**
 * The marker that starts the agent's words in the chat: its first line of each reply block, and
 * of each continuation after a step interrupted it, at column 0. One glyph in one place, none of
 * the step marks (`⏺ ◆ ✓ ✗ › ⎿ ▸`); drawn bold with no accent colour. It is East Asian Ambiguous
 * width: narrow in common terminals, double-wide in some CJK ones. The width arithmetic assumes
 * one column for it (and one for the space, `AGENT_MARK_COLUMNS`), so where a terminal draws it
 * wide the marked row is one column wider than the screen.
 */
export const AGENT_MARK = '▎';

/** The columns the marker and the space after it take: a reply is rendered this much narrower. */
export const AGENT_MARK_COLUMNS = 2;

/** What ends a code line that is cut at the width. */
export const FENCE_CUT_MARK = '…';

/** What a tab in code is drawn as: a tab stop is the terminal's to place, and would break the cut. */
export const CODE_TAB = '  ';

/** The width of the rule that opens a fenced code block, its language label included. */
export const FENCE_RULE_WIDTH = 32;

/** The longest language label a code block's rule shows; a longer tag is cut with an ellipsis. */
export const FENCE_TAG_MAX = 20;

/** What the rule is drawn with, and how many of them come before the label. */
export const FENCE_RULE_CHAR = '─';
export const FENCE_RULE_LEAD = 2;

/**
 * The columns a label costs: the lead of the rule, a space on each side and the least rule that
 * follows. A rule too narrow for a label of at least one column has none.
 */
export const FENCE_LABEL_OVERHEAD = 6;

/**
 * The line a theme gives the library for the end of a code block, so that it can be removed from
 * what is drawn: a block ends where its indent does, and a fence line is never printed.
 */
export const FENCE_END_LINE = '\u0000';

/** A line that opens a fence: its indent, its marker, then the info text. */
export const OPENING_FENCE = /^( {0,3})(`{3,}|~{3,})(.*)$/;

/** A heading written with `#`s: at most three spaces, one to six of them, then a space or the end. */
export const HEADING_LINE = /^ {0,3}#{1,6}(?:[ \t]|$)/;

/** A line that closes a fence: only a marker, after at most three spaces, then nothing but spaces. */
export const CLOSING_FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;

/** The line under a setext heading's title: `=` for level 1, `-` for level 2. */
export const SETEXT_UNDERLINE = /^ {0,3}(=+|-+)[ \t]*$/;

/** The `#`s a setext underline stands for. */
export const SETEXT_MARKS: Record<string, string> = { '=': '#', '-': '##' };

/** A thematic break (a rule): three or more of `-`, `*` or `_`, spaces between them allowed. */
export const THEMATIC_BREAK = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;

/** The line under a table's header: cells of dashes (and colons) between pipes, at least one pipe. */
export const TABLE_DELIMITER =
  /^ {0,3}(?=[^|]*\|)\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;

/** A line that can be a setext title: plain paragraph text, not a quote, list, heading, table, fence or HTML. */
export const SETEXT_TITLE = /^ {0,3}(?![>#|<]|[-*+](?:[ \t]|$)|\d+[.)](?:[ \t]|$)|`{3}|~{3})\S/;
