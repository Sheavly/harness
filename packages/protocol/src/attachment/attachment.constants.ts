/** The most bytes one stored attachment may hold. */
export const MAX_ATTACHMENT_BYTES = 32 * 1024 * 1024;

/**
 * The most base64 text an inline attachment may hold: `MAX_ATTACHMENT_BYTES` encoded (a test pins
 * the two together). An HTTP request is bounded by its own body limit, which is lower, so a larger
 * file is uploaded instead.
 */
export const MAX_INLINE_ATTACHMENT_BASE64_CHARS = 44_739_244;

/**
 * The most base64 text all the inline attachments of one message may hold together:
 * `MAX_MESSAGE_ATTACHMENT_BYTES` encoded. A tool's result is held to it before anything is decoded.
 */
export const MAX_MESSAGE_INLINE_ATTACHMENT_BASE64_CHARS = 134_217_728;

/** The most attachments one message may carry. */
export const MAX_ATTACHMENTS_PER_MESSAGE = 20;

/**
 * The most attachment references all the lines of a conversation's queue may hold together. Each
 * change to the queue is a stream entry carrying the whole queue, references included, so this
 * bounds it as `MAX_QUEUED_CHARS` bounds the text.
 */
export const MAX_QUEUED_ATTACHMENTS = 100;

/** The most bytes all the attachments of one message may hold together. */
export const MAX_MESSAGE_ATTACHMENT_BYTES = 96 * 1024 * 1024;

/** What a media type, a file name and the facts kept about a file may hold. */
export const MAX_MEDIA_TYPE_CHARS = 127;
export const MAX_ATTACHMENT_NAME_CHARS = 255;
export const MAX_ATTACHMENT_FACTS = 8;
export const MAX_FACT_KEY_CHARS = 32;
export const MAX_FACT_TEXT_CHARS = 200;

/** A media type as a registry names it: lowercase `type/subtype`, with no parameters. */
export const MEDIA_TYPE_PATTERN = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/;

/** A file name as it is kept: one name, never a path (the validator also refuses what is below). */
export const ATTACHMENT_NAME_PATTERN = /^[^\\/]+$/;

/**
 * The code points a file name may not hold, as inclusive ranges: control characters (C0, delete
 * and C1), the soft hyphen, the Arabic letter mark, the zero-width and joining format
 * characters (not the joiner), the line and paragraph separators, the bidirectional overrides and isolates (a name
 * that reads `photo‮gpj.exe` in a UI), the byte order mark, the blank glyphs (Hangul fillers,
 * Braille blank, Mongolian vowel separator), the variation selectors but the emoji one, the interlinear annotation
 * marks, and the Unicode tag characters (which a person cannot see and a model can read).
 */
export const FORBIDDEN_NAME_RANGES: readonly (readonly [number, number])[] = [
  [0x0000, 0x001f],
  [0x007f, 0x009f],
  [0x00ad, 0x00ad],
  [0x034f, 0x034f],
  [0x061c, 0x061c],
  [0x115f, 0x1160],
  [0x17b4, 0x17b5],
  [0x180b, 0x180f],
  // The zero-width joiner (U+200D) is allowed: emoji sequences and some scripts need it.
  [0x200b, 0x200c],
  [0x200e, 0x200f],
  [0x2028, 0x202e],
  [0x2060, 0x206f],
  [0x2800, 0x2800],
  [0x3164, 0x3164],
  // The emoji variation selector (U+FE0F) is allowed too: most emoji sequences end in it.
  [0xfe00, 0xfe0e],
  [0xfeff, 0xfeff],
  [0xffa0, 0xffa0],
  [0xfff9, 0xfffb],
  [0x13430, 0x1343f],
  [0x1bca0, 0x1bca3],
  [0x1d173, 0x1d17a],
  [0xe0000, 0xe007f],
  [0xe0100, 0xe01ef],
];
