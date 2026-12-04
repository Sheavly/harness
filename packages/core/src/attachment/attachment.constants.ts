/**
 * The image formats the core knows: the ones every vision model takes. They are also what a
 * provider takes as they are when it does not say (`Provider.native`).
 */
export const IMAGE_MEDIA_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const;

/** The largest width or height an image may state, and the most pixels it may have, in all. */
export const MAX_IMAGE_DIMENSION = 32_768;
export const MAX_IMAGE_PIXELS = 100_000_000;

/** A type's name: `<owner>.<name>`, lowercase, like every contribution. */
export const ATTACHMENT_TYPE_NAME_PATTERN = /^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$/;

/**
 * What an attachment type's `toText` may take and give: it is stopped after this long (its signal
 * aborts and the call goes on without the text), and what it returns is cut to this many
 * characters, so one file cannot hold a model call hostage or fill memory.
 */
export const TEXT_FORM_TIMEOUT_MS = 10_000;
export const MAX_ATTACHMENT_TEXT_CHARS = 2_000_000;

/**
 * The last C1 control character. A file's text drops every hidden character the protocol refuses in
 * a name (`FORBIDDEN_NAME_RANGES`: zero-width and blank characters, direction marks, the variation
 * selectors but the emoji one, the Unicode tag characters a model can read as hidden ASCII) except
 * the controls up to this one, which are handled on their own: tab and line breaks stay, any other
 * becomes a space. Zero-width joiners and the emoji selector stay, since scripts and emoji need them.
 */
export const LAST_C1_CODE = 0x9f;

/** The UTF-16 code units that start a surrogate pair: a cut must not leave one alone. */
export const HIGH_SURROGATE_FIRST = 0xd800;
export const HIGH_SURROGATE_LAST = 0xdbff;

/**
 * How much of a file's text goes into a message: at most this many characters for one attachment,
 * and this many for all the attachments of one message. The rest is read with `read_attachment`.
 */
export const MAX_INLINE_TEXT_CHARS = 12_000;
export const MAX_MESSAGE_INLINE_TEXT_CHARS = 40_000;

/**
 * The most file text, and the most time, one presentation of a whole history may spend. The newest
 * messages are shown first; an attachment past either is named instead, so a long history of files
 * cannot grow a call or hold it up.
 */
export const MAX_CALL_INLINE_TEXT_CHARS = 120_000;
export const PRESENT_TIMEOUT_MS = 30_000;

/** The label an attachment reference is written with wherever the model reads one: `attachment=<id>`. */
export const ATTACHMENT_REF_LABEL = 'attachment=';
