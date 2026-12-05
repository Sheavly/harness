/** Fixed, vetted validators of a text field. */
export const FIELD_FORMATS = ['email', 'url', 'identifier'] as const;

/** Maximum characters of a text field's value. */
export const MAX_FIELD_TEXT_CHARS = 20_000;

export const MAX_FIELD_LABEL_CHARS = 128;
export const MAX_FIELD_HELP_CHARS = 500;
export const MAX_FIELD_PLACEHOLDER_CHARS = 200;
export const MAX_FIELD_OPTIONS = 100;

/** Maximum characters of a pattern's source, and of the message shown when it does not match. */
export const MAX_PATTERN_SOURCE_CHARS = 200;
export const MAX_PATTERN_MESSAGE_CHARS = 200;

/**
 * The longest value a pattern is run against. A field with a `pattern` must declare a
 * `maxLength` of at most this, so the work of one match is bounded by the input. This does not
 * bound a catastrophic backtracking pattern: see "Patterns" in docs/view.md.
 */
export const MAX_PATTERN_INPUT_CHARS = 2000;

/** The longest email address (RFC 5321's path limit), checked before the format is. */
export const MAX_EMAIL_CHARS = 254;

/** The longest identifier a field with `format: 'identifier'` takes. */
export const MAX_IDENTIFIER_CHARS = 128;

/** The one own key a view's data and an invocation's values may never hold (prototype pollution). */
export const FORBIDDEN_VALUE_NAME = '__proto__';

/** The flags every pattern is compiled with: ECMAScript's `v` (unicodeSets) mode. */
export const PATTERN_FLAGS = 'v';

/** A text with one `@`, none of whitespace, and a dot in its domain. Not a proof of delivery. */
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** A letter or underscore, then letters, digits, underscores and hyphens. */
export const IDENTIFIER_PATTERN = /^[A-Za-z_][A-Za-z0-9_-]*$/;

/** `{n}`, `{n,}` or `{n,m}` read at the start of a slice of the source: groups 1, 2 and 3. */
export const BRACE_QUANTIFIER_PATTERN = /^\{(\d{1,6})(,(\d{0,6}))?\}/;

/** The longest brace quantifier `BRACE_QUANTIFIER_PATTERN` reads: `{999999,999999}`. */
export const BRACE_QUANTIFIER_MAX_CHARS = 15;

/** A `\1`-style backreference starts with a non-zero digit after the backslash. */
export const BACKREFERENCE_DIGIT_PATTERN = /^[1-9]$/;

/** `\p{...}` names that match strings (alternations of sequences), which a quantifier could split. */
export const STRING_PROPERTY_PATTERN = /^(?:RGI_Emoji|Basic_Emoji|Emoji_Keycap_Sequence)/;

/**
 * The limits of the pattern grammar (see "Patterns" in docs/view.md). A pattern has at most one
 * unbounded quantifier, at most `MAX_PATTERN_QUANTIFIERS` quantifiers, bounded ones repeat at most
 * `MAX_PATTERN_REPEAT` times, a group has at most `MAX_PATTERN_ALTERNATIVES` alternatives, and the
 * product of every bounded quantifier's number of choices (`max - min + 1`) and every group's
 * number of alternatives is at most `MAX_PATTERN_CHOICES`.
 */
export const MAX_PATTERN_QUANTIFIERS = 8;
export const MAX_PATTERN_UNBOUNDED = 1;
export const MAX_PATTERN_REPEAT = 100;
export const MAX_PATTERN_ALTERNATIVES = 8;
export const MAX_PATTERN_CHOICES = 10_000;

/** URL schemes a field with `format: 'url'` takes. */
export const FIELD_URL_PROTOCOLS = ['http:', 'https:'] as const;

/** The longest URL a field with `format: 'url'` takes. */
export const MAX_FIELD_URL_CHARS = 2048;

/**
 * The messages of the constraint language, the same in every runtime and for every value: they
 * never hold the value. `{n}` is the constraint's number as the shortest decimal JavaScript
 * writes (`String(n)`). A message with a count has a `one` form for a count of 1.
 */
export const FIELD_MESSAGES = {
  required: 'required',
  invalidName: 'the values hold a name that is not allowed',
  notText: 'must be text',
  notNumber: 'must be a number',
  notWhole: 'must be a whole number',
  notBoolean: 'must be true or false',
  notList: 'must be a list',
  notOption: 'not one of the options',
  repeatedOption: 'each option at most once',
  email: 'not a valid email address',
  url: 'not a valid URL',
  identifier: 'not a valid identifier',
  atLeastChars: { one: 'at least 1 character', other: 'at least {n} characters' },
  atMostChars: { one: 'at most 1 character', other: 'at most {n} characters' },
  atLeastItems: { one: 'select at least 1', other: 'select at least {n}' },
  atMostItems: { one: 'select at most 1', other: 'select at most {n}' },
  atLeast: 'at least {n}',
  atMost: 'at most {n}',
  step: 'must be in steps of {n}',
} as const;

/** The placeholder of a message's number. */
export const MESSAGE_NUMBER_PLACEHOLDER = '{n}';

/** The tolerance when a number is tested against a step, for binary floating point's sake. */
export const STEP_TOLERANCE = 1e-9;
