/**
 * The image formats the core knows: the ones every vision model takes. A provider that sends them
 * as they are lists them in `Provider.native`; one that says nothing gets none.
 */
export const IMAGE_MEDIA_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const;

/**
 * The largest width or height an image may state. It is the strictest limit of the model APIs
 * (Anthropic refuses an image with a side over 8000 pixels, and then refuses every later request
 * that carries it), so a larger image is refused when it is kept, never stored to break the chat.
 */
export const MAX_IMAGE_DIMENSION = 8_000;

/** Base64 characters read to find an image's size: its header, which can follow a long EXIF block. */
export const IMAGE_HEADER_CHARS = 1_048_576;

/**
 * The most files one fitted image may become (tiles of a very tall page). A message holds at most
 * 20 files, and many images in one request lower what some APIs take of each, so a fitter is
 * held to a few.
 */
export const MAX_FITTED_FILES = 8;

/**
 * How long a fitter may take for one image. It is stopped after this long (its signal aborts and
 * the image is refused), and a fitter that ignores its signal is not waited for, so one image
 * cannot hold an upload or a tool call hostage.
 */
export const FIT_TIMEOUT_MS = 30_000;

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
 * The most characters of a file's text one `read_attachment` call returns: twice what a message
 * shows of one file, so reading on costs fewer calls than the first look did.
 */
export const MAX_READ_ATTACHMENT_CHARS = 24_000;

/**
 * The most file text, and the most time, one presentation of a whole history may spend. The newest
 * messages are shown first; an attachment past either is named instead, so a long history of files
 * cannot grow a call or hold it up.
 */
export const MAX_CALL_INLINE_TEXT_CHARS = 120_000;
export const PRESENT_TIMEOUT_MS = 30_000;

/**
 * The most native attachment bytes, and the most native attachments, one presentation of a whole
 * history may put in a request. Every model call reads and base64-encodes each native file of the
 * history again, so without a bound one long conversation of screenshots grows each call (a file
 * may hold 32 MiB, a message 20 files) until the provider refuses the request. Both are estimates
 * of what a provider takes, not limits any provider documents: the smallest request limit of the
 * adapters (Anthropic's, checked 2026-12-03) is 32 MB, OpenAI's is far larger, and the base64 text
 * is a third larger than the raw bytes. 20 MiB of raw bytes (20_971_520, about 27 MiB encoded)
 * keeps a request under that smallest limit with room for its text and tools, so no provider
 * refuses a request for its images alone; a history past it shows its newest images and names the
 * older ones. 40 files is twice what one message may hold. The newest messages are shown first; a
 * file past either is named instead and its bytes are never read.
 */
export const MAX_CALL_NATIVE_BYTES = 20_971_520;
export const MAX_CALL_NATIVE_ATTACHMENTS = 40;

/** The label an attachment reference is written with wherever the model reads one: `attachment=<id>`. */
export const ATTACHMENT_REF_LABEL = 'attachment=';
