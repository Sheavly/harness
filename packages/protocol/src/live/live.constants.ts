/**
 * The media types a live frame may carry, and the only ones. The list is the one definition: the
 * host checks the bytes against it, the writer and the reader of the wire refuse any other, and a
 * UI never has to decide what to do with a type it does not know.
 */
export const LIVE_MEDIA_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

/** The most bytes of one frame's payload (2 MiB). The extension's host, the writer and the reader all refuse more. */
export const MAX_LIVE_FRAME_BYTES = 2 * 1024 * 1024;

/**
 * The most frames per second one stream passes. The host drops the excess and keeps the latest,
 * so a producer that pushes faster costs nothing beyond the push.
 */
export const MAX_LIVE_FRAMES_PER_SECOND = 30;

/** The most streams one conversation has open at once, and the most one live request may follow. */
export const MAX_LIVE_STREAMS = 4;

/** The largest width or height, in pixels, a frame may declare. */
export const MAX_LIVE_DIMENSION = 16_384;

/**
 * The most bytes of a frame's header JSON. A header is a stream name, four numbers and a media
 * type, so this is a wide margin; a reader refuses a longer one before it allocates anything.
 */
export const MAX_LIVE_HEADER_BYTES = 1024;

/**
 * The size of each length prefix of the live wire: an unsigned 32-bit integer, BIG-ENDIAN (network
 * order), first the header's length and then the payload's. A frame is
 * `[u32 headerLength][header JSON, UTF-8][u32 payloadLength][payload]`, one after the other with
 * nothing between them.
 */
export const LIVE_LENGTH_PREFIX_BYTES = 4;

/** The content type the live route answers: raw bytes of length-prefixed frames, never server-sent events. */
export const LIVE_CONTENT_TYPE = 'application/octet-stream';
