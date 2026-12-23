/** The window the frame rate is counted over: at most `MAX_LIVE_FRAMES_PER_SECOND` frames pass in any one of it. */
export const LIVE_RATE_WINDOW_MS = 1000;

/** The members `push` takes; any other is refused, so a stream name or a time an author supplies cannot ride along. */
export const LIVE_PUSH_FIELD_NAMES: readonly string[] = ['bytes', 'mediaType', 'width', 'height'];

/** The first bytes of a PNG file. */
export const PNG_SIGNATURE: readonly number[] = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** The first bytes of a JPEG file: the start-of-image marker and the first byte of the next marker. */
export const JPEG_SIGNATURE: readonly number[] = [0xff, 0xd8, 0xff];

/** `RIFF`, the four bytes of a WebP file that come before its size. */
export const RIFF_SIGNATURE: readonly number[] = [0x52, 0x49, 0x46, 0x46];

/** `WEBP`, the four bytes after a RIFF file's size. */
export const WEBP_FORM: readonly number[] = [0x57, 0x45, 0x42, 0x50];

/** Where a RIFF file says what it holds, after its signature and its 4-byte size. */
export const RIFF_FORM_OFFSET = 8;
