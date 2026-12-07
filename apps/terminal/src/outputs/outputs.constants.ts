/** The most lines of a command's output shown under its step: the last ones, where it says how it ended. */
export const PREVIEW_TAIL_LINES = 4;

/** The most matches of a search shown under its step. */
export const PREVIEW_MATCHES = 3;

/**
 * The most lines of a file `read_file` read that are shown under its step. `0` turns the preview
 * off: a read is then only its summary line, as before.
 */
export const PREVIEW_READ_LINES = 4;

/** The most UTF-16 units of one source line (a match, a line read) kept before the look cuts it to the width. */
export const SOURCE_LINE_MAX = 300;

/**
 * The most lines of a step's output `/output <n>` shows: the start, where a command says what it
 * ran, and the end, where it says how it went. Lines between are counted, not drawn.
 */
export const STEP_OUTPUT_FIRST_LINES = 30;
export const STEP_OUTPUT_LAST_LINES = 90;

/** The most UTF-16 units of one search row (a path, `path:line`) kept before the look cuts it to the width. */
export const SEARCH_ROW_MAX = 300;

/** How many outputs are kept to expand: the oldest give way, so a long chat holds a bounded few. */
export const MAX_KEPT_OUTPUTS = 50;

/** The most characters of one output kept: its end, which is what a person came to read. */
export const MAX_KEPT_OUTPUT_CHARS = 200_000;

/** What an output's rows and markers start with: under the text of the step's result (`  ⎿ `). */
export const OUTPUT_ROW_INDENT = '    ';

/** The columns taken by the indent and the cue a preview row sits behind, which a row is cut short of. */
export const PREVIEW_INDENT_COLUMNS = 6;

/**
 * The two notes a command result may carry under its `Full output: output_ref=…` line, written for
 * the model (`renderOutputReference`, in core). The screen drops them with the line; a test pins
 * both texts to the ones core writes.
 */
export const OUTPUT_REFERENCE_NOTES = [
  'The output shown is a shortened preview. Read the rest with read_output (output_ref and offset) or find text in it with search_output. Do not rerun the command to see it.',
  'The stored output is not everything the command printed; do not treat it as whole.',
] as const;

/** The pattern of the id in a reference line: a lowercase UUID, as `outputRefSchema` accepts. */
export const OUTPUT_REFERENCE_UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

/** What `/output` says before any step has output to show. */
export const NO_OUTPUTS_TEXT = 'No command or search output kept in this chat yet.';
