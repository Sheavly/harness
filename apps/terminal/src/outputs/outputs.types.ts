/**
 * What a step's output is drawn as under its result: `tail` is the last lines of a command's
 * output (the hidden ones are the earlier ones), `matches` a search's count and first matches (the
 * hidden ones are the later ones). Every text is escaped and one line, uncut: the look cuts it to
 * the width it draws at.
 */
export type StepPreview = {
  kind: 'tail' | 'matches' | 'read';
  /** What the search found, in a few words (`12 matches in 4 files`); `undefined` for a tail. */
  heading: string | undefined;
  /** A tail's lines, a search's `path:line` rows, or a file's first lines (`read`), as written. */
  rows: string[];
  /** How many lines or matches the output holds beyond `rows`. */
  hidden: number;
  /** A `matches` preview: the text each row matched and the language its path names, in step with `rows`. */
  matchCode?: (PreviewCode | undefined)[];
  /** A `read` preview: what its lines are, so they can be numbered and highlighted. */
  source?: SourceLines;
};

/** One line of source and the language to read it as (`undefined`: not code we colour). */
export type PreviewCode = { text: string; lang: string | undefined };

/** Where a file's lines came from: the language its path names, and the real number of its first line. */
export type SourceLines = { lang: string | undefined; firstLine: number };

/** A preview with the number its full output was kept under, or `undefined` when nothing is hidden. */
export type DrawnStepPreview = StepPreview & { number: number | undefined };

/**
 * One step's output kept for the chat to show in full (`/output <n>`), numbered in the order the
 * steps ended.
 */
export type KeptStepOutput = {
  number: number;
  /** What the step was: the model's description of the call, and its command when it ran one. */
  title: string;
  /** The output without escape codes, its end if it was longer than `MAX_KEPT_OUTPUT_CHARS`. */
  content: string;
  /** How many lines the output holds. */
  lines: number;
  /** A file's lines: shown numbered from `firstLine` and highlighted by `lang`, not as command output. */
  source?: SourceLines;
};
