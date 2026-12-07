/**
 * The most characters of one code block that are read for colour. Past it the lines are drawn
 * plain (and still escaped): a highlighter that reads a model's text must not be made to work
 * without end by it.
 */
export const HIGHLIGHT_BLOCK_MAX = 50_000;

/**
 * The most UTF-16 units of one line that are read for colour; the rest of a line is drawn plain.
 * A code block's row keeps no more than this of a line (a row is cut to the width anyway).
 */
export const HIGHLIGHT_LINE_MAX = 2_000;

/** The most levels a script can be inside at once (templates, `{}`, JSX), so the state stays small. */
export const MAX_SCRIPT_FRAMES = 12;

// The patterns below are sticky (`y`): each is tried at one position, so a scan never starts over,
// and none has a quantifier inside a quantifier, so none can back off through its input.

/** An identifier at the position (`$`, `_` and Unicode letters allowed). */
export const SCRIPT_IDENT = /[\p{ID_Start}$_][\p{ID_Continue}$]*/uy;

/** A number: hex, binary, octal, or decimal with separators, a fraction, an exponent, and a `n` suffix. */
export const SCRIPT_NUMBER =
  /0[xX][\da-fA-F_]*n?|0[bB][01_]*n?|0[oO][0-7_]*n?|(?:\d[\d_]*(?:\.[\d_]*)?|\.\d[\d_]*)(?:[eE][+-]?\d[\d_]*)?n?/y;

/** `@name` or `@a.b`, a decorator. */
export const SCRIPT_DECORATOR = /@[\p{ID_Start}$_][\p{ID_Continue}$.]*/uy;

/** The name of a JSX tag or attribute: `Foo.Bar`, `data-x`, `xlink:href`. */
export const JSX_NAME = /[\p{ID_Start}$_][\p{ID_Continue}$:.-]*/uy;

/** The flags after a regular expression literal. */
export const REGEX_FLAGS = /[a-z]*/y;

/** A capitalised name with a lower-case letter in it (`Promise`), which is not a constant (`MAX_DELAY`). */
export const PASCAL_CASE = /^[A-Z][\w$]*[a-z]/;

/** What follows a word that is a name here (`type: 1`, `of,`) and not the keyword it can also be. */
export const NAME_FOLLOWER = /\s*[:,)=;.]/y;

/** A run of spaces. */
export const SPACES = / +/y;

/** A string followed by `:`, which in JSON is a key. */
export const KEY_FOLLOWER = /\s*:/y;

/** The words after which `/` starts a regular expression and not a division. */
export const REGEX_PRECEDING_WORDS =
  'return typeof instanceof in of new delete void throw case do else yield await';

/** The words after which a name is a class (`class A extends B`). */
export const CLASS_WORDS = 'class extends';

/** The words after which a name is a type, in TypeScript. */
export const TYPE_WORDS = 'type interface enum namespace implements';

/** The names of the built-in types, which are types after the tokens of `TYPE_LEAD`. */
export const PRIMITIVE_TYPES = 'string number boolean any unknown never object symbol bigint';

/** What can come just before a type: an annotation `:`, a union `|`, an intersection `&`, `<`, `as`. */
export const TYPE_LEAD = ': | & < as satisfies keyof extends implements readonly';

/** Words that are also names (`type`, `of`, `from`): a keyword unless used as a property or a key. */
export const CONTEXTUAL_WORDS =
  'of from as type is async declare readonly infer keyof module namespace abstract override ' +
  'accessor asserts satisfies';

/** A CSS name: `--x`, `-webkit-box`, `a1`, `ü`. */
export const CSS_IDENT = /-{0,2}[\w\u0080-\uffff][\w\-\u0080-\uffff]*/y;

/** A CSS number with its unit or `%`. */
export const CSS_NUMBER = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?(?:%|[a-zA-Z]+)?/y;

/** A hex colour. */
export const CSS_HEX = /#[\da-fA-F]{3,8}(?![\w-])/y;

/** A CSS custom property, `$var` or `@var`. */
export const CSS_VARIABLE = /(?:--|[$@])[\w\-\u0080-\uffff]+/y;

/** `!important`, `!default`. */
export const CSS_BANG = /![a-zA-Z]+/y;

/** `@media`, `@include`. */
export const CSS_AT_RULE = /@[\w\-\u0080-\uffff]+/y;

/** The name of a CSS declaration, possibly empty. */
export const CSS_PROPERTY = /[\w\-$@\u0080-\uffff]*/y;

/** A name in a selector after `.`, `#`, `%` or `:`. */
export const CSS_SELECTOR_NAME = /[\w\-\u0080-\uffff]+/y;

/** The `:` after a name, spaces allowed. */
export const CSS_COLON = /\s*:/y;

/** A number in generic code: hex, or decimal with a fraction and an exponent. */
export const GENERIC_NUMBER = /0[xX][\da-fA-F_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?/y;

/** An identifier or keyword in generic code. */
export const GENERIC_WORD = /[A-Za-z_$][\w$]*/y;

/** A character that, just before a comment marker, makes it part of a word, address or variable. */
export const COMMENT_GLUE = /[\w:$]/;
