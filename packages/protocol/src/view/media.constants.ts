/** The input a `media` component may declare it forwards; a UI sends nothing it was not offered. */
export const MEDIA_INPUT_EVENTS = ['pointer', 'wheel', 'key', 'text'] as const;

/** The most events one batch holds. The runtime sends fewer; the schema refuses more. */
export const MAX_MEDIA_BATCH_EVENTS = 64;

/** The most batches per second a `media` component may ask for; also the default. */
export const MAX_MEDIA_RATE = 30;

/** The longest `alt` of a media component: it is the section title when the media degrades. */
export const MAX_MEDIA_ALT_CHARS = 500;

/**
 * The longest id of a component that degrades: its degradation derives ids by a suffix, and a
 * component id is capped at 64.
 */
export const MAX_DEGRADABLE_ID_CHARS = 56;

/** The largest side of the aspect ratio of a media component. */
export const MAX_MEDIA_ASPECT = 10_000;

/** The longest `KeyboardEvent.key` or `code` an event carries. */
export const MAX_MEDIA_KEY_CHARS = 32;

/** The most characters of one `text` input (IME or paste). */
export const MAX_MEDIA_TEXT_CHARS = 1000;

/** The largest scroll distance of one wheel event, either way. */
export const MAX_MEDIA_WHEEL_DELTA = 10_000;

/** The pointer buttons: primary, auxiliary, secondary. */
export const MEDIA_POINTER_BUTTONS = [0, 1, 2] as const;

/** The pointer phases. A `move` is the one a runtime coalesces. */
export const MEDIA_POINTER_PHASES = ['down', 'up', 'move'] as const;

/** The key phases. */
export const MEDIA_KEY_PHASES = ['down', 'up'] as const;

/** The text of the line a degraded media component shows after its alt. */
export const MEDIA_DEGRADED_NOTE = 'live view not available here';

/** The legacy key code of Escape. */
export const ESCAPE_KEY_CODE = 27;

/**
 * A control character (C0, DEL or C1) that is not a tab (U+0009) or a line feed (U+000A): none is
 * ever in the `text` of an input. It has no `g` flag, so `test` keeps no state between calls.
 */
export const FORBIDDEN_TEXT_CONTROL = /[\p{Cc}--[\t\n]]/v;

/** The Escape control character, U+001B. */
export const ESCAPE_CHARACTER = '\u001b';
