/**
 * The characters one `read_attachment` call returns: `DEFAULT_READ_LENGTH` unless the model asks
 * for another, and never more than `MAX_READ_LENGTH`, twice what a message shows of one file. The
 * run service holds the same cap itself, so a larger ask cannot get past it; a test pins that the
 * two agree.
 */
export const DEFAULT_READ_LENGTH = 12_000;
export const MAX_READ_LENGTH = 24_000;

/**
 * The fewest characters a window may ask for: one character can be half of an emoji, which a
 * window never splits, so a window of one could be empty and the offset would not move on.
 */
export const MIN_READ_LENGTH = 2;
