/** A component's id: unique within one view; a patch addresses a component by it. */
export const COMPONENT_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;

/**
 * The `type` of a component: a short lowercase word. A component of a type this version does not
 * know is kept only when its type has this shape, and a marker names a type only when it does.
 */
export const COMPONENT_TYPE_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;

/** A view's key: unique per owner. */
export const VIEW_KEY_PATTERN = /^[a-z0-9][a-z0-9._-]{0,127}$/;

/** A field's, table column's or table cell's name. */
export const FIELD_NAME_PATTERN = /^[a-z][a-zA-Z0-9_]{0,63}$/;

/** The language of a `code` component: a short lowercase label, never a path. */
export const LANGUAGE_PATTERN = /^[a-z0-9+#-]{1,32}$/;

/**
 * A URL holds no whitespace, control or format character (bidi and zero-width controls included):
 * `new URL` would silently strip some of them, so the stored text would differ from what is parsed.
 */
export const PLAIN_URL_PATTERN = /^[^\s\p{Cc}\p{Cf}]+$/u;

/** The only URL schemes a link may use. Anything else (`javascript:`, `file:`, `data:`) is refused. */
export const URL_PROTOCOL_PATTERN = /^(?:https?|mailto)$/;

/**
 * How a link URL starts, checked on the text as written: `http://` or `https://` and a first
 * character of the host, or `mailto:` and something after it. `new URL` is lenient (it reads
 * `https:/a` and `https:///a` as hosts), and the text is kept as written, so the shape is held here.
 */
export const LINK_URL_PREFIX_PATTERN = /^(?:https?:\/\/[^/?#\\]|mailto:.)/i;

/** A percent-encoded C0 control or DEL (`%00`-`%1F`, `%7F`, any case): never in a link. */
export const LINK_PERCENT_CONTROL_PATTERN = /%(?:[01][0-9a-f]|7f)/i;

/** Semantic tokens for colour. Never colours themselves; a UI maps them to its theme. */
export const TONES = [
  'neutral',
  'muted',
  'accent',
  'info',
  'success',
  'warning',
  'danger',
] as const;

export const SIZES = ['small', 'normal', 'large'] as const;

/** Responsive classes of a surface's width (`narrow` under 60 columns, `wide` from 120). */
export const WIDTH_CLASSES = ['narrow', 'medium', 'wide'] as const;

/** Maximum characters of one text run. */
export const MAX_RUN_TEXT_CHARS = 2000;

/** Maximum characters of an inline text given as one string. */
export const MAX_INLINE_TEXT_CHARS = 4000;

/** Maximum runs of an inline text given as runs. */
export const MAX_INLINE_RUNS = 64;

/** Maximum characters of a link's URL. */
export const MAX_LINK_URL_CHARS = 2048;

/** Maximum characters of a text kept inline; a longer one is an attachment. */
export const MAX_TEXT_REF_CHARS = 48_000;

/** Maximum characters of a component's `alt`. */
export const MAX_ALT_CHARS = 1000;

/** Maximum serialized bytes of an action's `payload`. */
export const MAX_ACTION_PAYLOAD_BYTES = 4096;

/**
 * The deepest any JSON a view carries may nest (an action's `payload`, an invocation's `values`, a
 * view's `data`), checked before any recursive parse reads it.
 */
export const MAX_VIEW_JSON_DEPTH = 32;

/**
 * The key a `choice` submits its selection under: `values: { selected: [value, ...] }`, an array
 * of the chosen option values (one element for a single choice).
 */
export const CHOICE_VALUES_KEY = 'selected';

/** Maximum entries of an invocation's `values`: a form holds at most this many fields. */
export const MAX_INVOCATION_VALUES = 32;

/** Maximum serialized bytes of an invocation's `values`. */
export const MAX_INVOCATION_VALUES_BYTES = 1_048_576;

/** Maximum entry types a `node-entries` source filters on. */
export const MAX_SOURCE_ENTRY_TYPES = 16;
