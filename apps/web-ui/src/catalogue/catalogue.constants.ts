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

/** The units of a size cell, and how many of one make one of the next (1024, as a file system counts). */
export const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB'];
export const BYTES_PER_UNIT = 1024;

/** The furthest moment from 1970 a date can hold, in milliseconds: past it, `Intl` throws, and a cell shows the number. */
export const MAX_TIME_MILLISECONDS = 8.64e15;

/** The seconds in a minute and in an hour, for a duration cell. */
export const SECONDS_PER_MINUTE = 60;
export const SECONDS_PER_HOUR = 3600;

/** The words only a screen reader reads in a table: the heading over the row buttons, and the name of the page buttons. */
export const ACTIONS_HEADING = 'Actions';
export const PAGES_NAME = 'Pages';

/** The labels of the two page buttons: a view cannot name them, since they only say which way they go. */
export const PAGE_LABELS = { prev: 'Previous', next: 'Next' };

/** The two ways a table turns, in the order its buttons are drawn: back, then forward. */
export const PAGE_DIRECTIONS = ['prev', 'next'] as const;

/** The size an image is drawn in when its view names none, or a word that is not one of the three. */
export const DEFAULT_IMAGE_SIZE = 'medium';

/** How many pixels one line and one page of a wheel turn are, for a browser that counts in them. */
export const PIXELS_PER_LINE = 16;
export const PIXELS_PER_PAGE = 800;

/** The words the stylesheet has for the proportions of a live picture not yet drawn, and where each begins (width over height). */
export const MEDIA_ASPECT_WORDS = ['widescreen', 'wide', 'standard', 'square', 'tall'] as const;
export const MEDIA_ASPECT_STEPS: readonly {
  word: (typeof MEDIA_ASPECT_WORDS)[number];
  from: number;
}[] = [
  { word: 'widescreen', from: 1.7 },
  { word: 'wide', from: 1.4 },
  { word: 'standard', from: 1.15 },
  { word: 'square', from: 0.9 },
];

/** The most pictures the page keeps across a change of layout: one for each stream, and the runtime follows four. */
export const MAX_KEPT_FRAMES = 4;

/**
 * The words of a live media component. They are the page's own, never a view's: the picture is the
 * only thing of the view in it, and what the user is told about where their typing goes is not
 * something an extension gets to word.
 */
export const MEDIA_TEXT = {
  unavailable: 'live view not available here',
  waiting: 'waiting for the first picture',
  ended: 'the live view has ended',
  failed: 'the live view was lost',
  refused: 'a picture of the live view was not shown',
  canCapture: 'Press Enter or click to type into this view. Escape gives the keyboard back.',
  pointerOnly: 'Pointer and scroll are sent to this view while they are over it.',
  captured: 'Keyboard captured',
  capturedLine: 'Everything you type goes to the view, and nowhere else. Press Escape to release.',
  approval: 'An approval is waiting for your answer. Press Escape to release the keyboard first.',
  to: 'Typing goes to extension',
  picture: 'live picture',
} as const;

/** The align a column is drawn with when its view names none, or a word that is not one of the three. */
export const DEFAULT_ALIGN = 'start';

/** The label of the one button of a choice: a view cannot name it, since a button that sends a choice says only that. */
export const SEND_LABEL = 'Send';

/** The size and the wrap a text has when its view names none, or names a word that is not one. */
export const DEFAULT_SIZE = 'normal';
export const DEFAULT_TEXT_WRAP = 'wrap';

/** The style a button is drawn in when its view names none, or a word that is not one of the four. */
export const DEFAULT_BUTTON_STYLE = 'default';

/** The most lines of code drawn: a page that draws a hundred thousand lines of one view is not usable. */
export const MAX_CODE_LINES_DRAWN = 2000;

/** The most lines of a log drawn, newest kept: a followed source can give far more than a page can hold. */
export const MAX_LOG_LINES_DRAWN = 2000;

/** How far from the bottom, in pixels, a log still counts as read to its end, so a rounding does not stop it following. */
export const FOLLOW_SLACK_PIXELS = 4;

/** What a progress shows as its percent: whole numbers, rounded down so nothing reads as done early. */
export const PERCENT_SCALE = 100;

/** The `max` of every `<progress>`: its `value` is always the fraction done, 0 to 1, in four decimals. */
export const PROGRESS_MAX = '1';
export const PROGRESS_DECIMALS = 4;

/** The state a progress is drawn in when its view names a word that is not one of the four. */
export const DEFAULT_PROGRESS_STATE = 'running';

/** The tone a progress is drawn in, by its state: a failure and a finish are said by colour and by the state's word. */
export const PROGRESS_TONES = {
  running: 'neutral',
  paused: 'warning',
  done: 'success',
  failed: 'danger',
};

/** A number as an attribute of an input (`min`, `max`, `step`): plain digits, never an exponent, so a browser reads what the view meant. */
export const PLAIN_NUMBER_PATTERN = /^-?\d{1,9}(\.\d{1,9})?$/u;

/** The step of a number field that takes whole numbers only, when its view names no step. */
export const WHOLE_NUMBER_STEP = '1';
