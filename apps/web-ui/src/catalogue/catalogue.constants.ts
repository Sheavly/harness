/** The tone a component with none, or with a word that is not one of the protocol's, is drawn in. */
export const NEUTRAL_TONE = 'neutral';

/**
 * The tones whose meaning is also said in a word, drawn before the text for a reader who sees no
 * colour: tone is never the only signal (spec §7.6). `neutral`, `muted` and `accent` mean nothing
 * a word would add.
 */
export const TONE_WORDS = {
  info: 'info',
  success: 'success',
  warning: 'warning',
  danger: 'danger',
};

/** The class of text only a screen reader reads: the word that says a tone, and nothing else. */
export const SCREEN_READER_CLASS = 'sw-sr-only';

/**
 * The heading levels a section may draw: the page's own heading is the first level, so a view's
 * sections start at the second, and HTML has no level past the sixth.
 */
export const FIRST_SECTION_HEADING = 2;
export const LAST_SECTION_HEADING = 6;

/** What every id, name and reference the catalogue derives starts with (`TOKEN_PATTERN` of the sweep). */
export const TOKEN_PREFIX = 'v-';

/** What `useId` writes besides letters and digits (colons, guillemets, underscores), which a token may not hold. */
export const NOT_TOKEN_CHARACTER = /[^a-z0-9]/gu;

/** The words a stack's gap has as `data-gap`, so the stylesheet and the component agree on them. */
export const DEFAULT_STACK_GAP = 'normal';
