/** The longest the runtime holds an input event before it sends the batch it is in, in milliseconds. */
export const MEDIA_BATCH_WINDOW_MS = 50;

/**
 * The longest one batch may be in flight, in milliseconds. Past it the call is aborted, reported
 * and left, and the next batch goes: an action that never answers cannot wedge the input for good.
 */
export const MEDIA_SEND_DEADLINE_MS = 10_000;

/** The deepest an object a UI hands over is copied (an event, its modifiers, and some room). */
export const MAX_INPUT_COPY_DEPTH = 4;

/** The most own properties of one object a UI hands over that are copied: more is not an event. */
export const MAX_INPUT_COPY_KEYS = 32;

/** The most media components mounted at once in one runtime. */
export const MAX_MEDIA_SESSIONS = 16;

/** The kinds of input that are the keyboard's: they go only while the component is captured. */
export const KEYBOARD_INPUT_KINDS = ['key', 'text'] as const;
