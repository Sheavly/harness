/** The name of the rule that expands a `markdown` component into core components. */
export const MARKDOWN_RULE = 'markdown';

/**
 * How many results the shared memo keeps (spec §4.6: an LRU of 64). Each is the converted
 * components of one source, keyed by the hash of its text and the place it stands.
 */
export const MARKDOWN_MEMO_SIZE = 64;

/**
 * The most container markers (`>`, a list bullet or number) one line may start with. The parser
 * takes time quadratic in how deep a line nests (20,000 characters of `> - ` take ten seconds),
 * and a view is at most 8 levels deep, so nothing real needs more.
 */
export const MAX_MARKDOWN_LINE_NESTING = 16;

/**
 * The fits a markdown is tried in, most structure first: it is converted as the first, and when
 * what that makes does not fit the wire (its size, its component count, how many a list or stack
 * holds) as the next, so only a source that fits as none of them is refused.
 */
export const MARKDOWN_FITS = ['structured', 'flat', 'merged', 'plain'] as const;

/**
 * The most nesting of inline styles (emphasis in strong in a link...) the converter descends.
 * Bounds its recursion whatever the source holds, with room above anything a reader writes.
 */
export const MAX_MARKDOWN_NESTING = 16;

/**
 * The most levels of nested blocks (a list in a list in a quote...) the converter flattens. A
 * source within the caps cannot nest more than about 140 (each level of indentation costs
 * characters), so this bounds the recursion and never refuses a real document.
 */
export const MAX_MARKDOWN_BLOCK_DEPTH = 200;

/**
 * The most `*`, `_` and `~` characters a source may hold. Resolving emphasis is quadratic in the
 * delimiters of one paragraph (20,000 of them take three seconds); at 3,000 the worst case is
 * about 60 ms. Nothing legitimate has more in 20,000 characters.
 */
export const MAX_MARKDOWN_DELIMITERS = 3000;

/**
 * The most lines of only `=` or `-` a source may hold (setext underlines and thematic breaks).
 * The parser re-reads its output for each one, so many of them are quadratic too.
 */
export const MAX_MARKDOWN_RULE_LINES = 500;

/**
 * The most lines a source may hold. The parser is quadratic in the lines of several constructs
 * (lazy continuation, setext, tables: 10,000 lines of any of them take one to five seconds), so a
 * cap on lines bounds every such construct at once, known or not, to the same few tens of
 * milliseconds. A view holds at most 500 components, so a document of more than 2,000 lines in
 * 20,000 characters (lines of ten characters or fewer) can only be one long code block or list of
 * words, which no UI draws well.
 */
export const MAX_MARKDOWN_LINES = 2000;

/**
 * The most container markers (`>`, a bullet, a number) a source may hold in all, counting those at
 * the start of every line. The parser's time is superlinear in them (24,000 markers take two
 * seconds); at 3,000 the worst case is about 50 ms. A view holds at most 500 components and a
 * list at most 200 items, so a real document has far fewer.
 */
export const MAX_MARKDOWN_MARKERS = 3000;

/**
 * The most lines that follow a container line with no blank line and open no container of their
 * own (lazy continuation: `> a` then `b`, `c`, ...). Each is quadratic (10,000 of them take
 * 2.5 seconds, whatever the depth); at 1,000 the worst case is about 30 ms. A line that wraps a
 * long bullet counts, so this refuses a hand-wrapped list of more than 1,000 wrapped lines
 * without one blank line.
 */
export const MAX_MARKDOWN_LAZY_LINES = 1000;

/**
 * The most entries the shared memo keeps, and the most serialized bytes of each: the memo holds
 * the converted components, which the wire check bounds at one view (`MAX_VIEW_BYTES`, 48 KiB),
 * never the parser's tree (a 20,000-character source makes a tree of about 5 MiB).
 */
export const MARKDOWN_MEMO_ENTRY_BYTES = 49_152;

/**
 * The most characters of a memo key: the source (`MAX_MARKDOWN_CHARS`, 20,000) and the place it
 * stands (`md` and an index for each of 8 levels, under 64). The key is the source itself, so
 * its bytes are counted in the memo's bound, at two bytes a character.
 */
export const MARKDOWN_MEMO_KEY_CHARS = 20_064;

/** Characters of the text a table's column label may be cut to: the wire label cap. */
export const MARKDOWN_COLUMN_LABEL_CHARS = 64;

/** One container marker at the start of a line: a quote, a bullet or a number, and the space after. */
export const CONTAINER_MARKER = /^ {0,3}(?:>|[-+*](?=[ \t]|$)|\d{1,9}[.)](?=[ \t]|$))[ \t]?/;

/** A blank line as CommonMark has it: nothing but spaces and tabs. */
export const BLANK_LINE = /^[ \t]*$/;

/** A line of only `=` or `-`: a setext underline or a thematic break. */
export const RULE_LINE = /^ {0,3}(?:=+|-+)[ \t]*$/;

/** The first host-looking name in a link's text (`bank.com`, `https://bank.com/x`, `www.a.co`). */
export const LABEL_HOST = /(?:^|[^a-z0-9-])((?:[a-z0-9-]+\.)+[a-z]{2,})(?![a-z0-9-])/i;

/** How much of a link's text is read for a host name: a host is at most 253 characters. */
export const MAX_LABEL_SCAN_CHARS = 256;

/** An emphasis or strikethrough delimiter character. */
export const DELIMITER = /[*_~]/g;

/** A table column's alignment as the wire names it. */
export const COLUMN_ALIGNS_BY_MARKDOWN = { left: 'start', right: 'end', center: 'center' } as const;

/**
 * The characters the escape rule of `sgrToRuns` (spec §6.1) removes besides the control and
 * format categories: line and paragraph separators, the combining grapheme joiner and the Hangul
 * fillers. Zero-width non-joiner and joiner are format characters the rule keeps.
 */
export const EXTRA_REMOVED_CODE_POINTS: readonly number[] = [
  0x2028, 0x2029, 0x034f, 0x115f, 0x1160, 0x3164, 0xffa0,
];

/** The variation selectors supplement, which the escape rule removes, inclusive. */
export const REMOVED_SELECTOR_RANGE = { from: 0xe0100, to: 0xe01ef } as const;

/** Controls and format characters (bidi, zero-width, tags): removed from text. */
export const REMOVED_CATEGORIES = /^[\p{Cc}\p{Cf}]$/u;

/** What stays of the removed categories: a tab, a line feed, the zero-width non-joiner and joiner. */
export const KEPT_CHARACTERS: readonly string[] = ['\t', '\n', '\u200c', '\u200d'];
