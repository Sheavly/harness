/**
 * What a step's output is drawn as under its result: `tail` is the last lines of a command's
 * output (the hidden ones are the earlier ones), `matches` a search's count and first matches (the
 * hidden ones are the later ones). Every text is escaped and one line, uncut: the look cuts it to
 * the width it draws at.
 */
export type StepPreview = {
  kind: 'tail' | 'matches';
  /** What the search found, in a few words (`12 matches in 4 files`); `undefined` for a tail. */
  heading: string | undefined;
  rows: string[];
  /** How many lines or matches the output holds beyond `rows`. */
  hidden: number;
};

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
};
