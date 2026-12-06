/**
 * The most serialized bytes of one feed entry or one view of a snapshot the runtime looks at. A
 * channel entry is at most 65,536 characters, which is at most four times that in UTF-8; a value
 * past it is refused before any schema reads it.
 */
export const MAX_FEED_VALUE_BYTES = 262_144;

/**
 * The most snapshot requests in a row a refusal may make without an entry applied in between: past
 * it the runtime stays `resyncing` and does not call the feed again until `resync()` or a snapshot.
 */
export const MAX_RESYNC_REQUESTS_IN_A_ROW = 3;

/** The width class a runtime resolves for when its UI does not say. */
export const DEFAULT_WIDTH_CLASS = 'medium';
