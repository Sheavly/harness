/** Where a view goes, by meaning. A prompt is another issue's own request, never a view. */
export const VIEW_SURFACES = ['transcript', 'status', 'panel', 'notification'] as const;

/** The surfaces whose views must have a title. */
export const TITLED_VIEW_SURFACES = ['panel', 'notification'] as const;

/** Why a view left the channel: its owner removed it, its ttl ran out, or its owner or the conversation ended. */
export const VIEW_REMOVAL_REASONS = [
  'removed',
  'expired',
  'owner-stopped',
  'conversation-closed',
] as const;

/** The longest a view's title may be, in characters. */
export const MAX_VIEW_TITLE_CHARS = 120;

/** The shortest a notification's ttl may be, in milliseconds. */
export const MIN_NOTIFICATION_TTL_MS = 1_000;

/** The longest a notification's ttl may be, in milliseconds. */
export const MAX_NOTIFICATION_TTL_MS = 60_000;

/** The most serialized bytes of a view's `data`, which only an override reads. */
export const MAX_VIEW_DATA_BYTES = 16_384;

/** The deepest a view's `data` may nest, checked before any recursive parse reads it. */
export const MAX_VIEW_DATA_DEPTH = 32;

/**
 * The widest the place, time, order and revision an entry is written with can be: the cursor and
 * the numbers at their longest, so the size of a put measured with them is never less than what
 * is written.
 */
export const WORST_CASE_ENTRY_STAMP = {
  cursor: 's9007199254740991',
  at: 9_007_199_254_740_991,
  order: 9_007_199_254_740_991,
  rev: 9_007_199_254_740_991,
};

/**
 * What an accepted change keeps free of an entry's cap, in characters, on top of the worst-case
 * stamp, so a put written later for any view admitted always fits `MAX_CHANNEL_ENTRY_CHARS`.
 */
export const VIEW_PUT_MARGIN_CHARS = 256;

/** The most operations one `view_patch` holds. */
export const MAX_PATCH_OPS = 50;

/** The most items one `append` operation adds. */
export const MAX_APPEND_ITEMS = 200;

/** The most live views a conversation holds, and so the most one snapshot lists. */
export const MAX_VIEWS_PER_CONVERSATION = 256;

/** What an entry of the views channel may be refused for by the fold. */
export const VIEW_REFUSAL_CODES = [
  'stale',
  'out_of_order',
  'unknown_view',
  'too_many_views',
  'invalid_view',
  'unknown_id',
  'ambiguous_id',
  'cannot_replace',
  'cannot_append',
  'cannot_remove',
] as const;

/**
 * The refusals that mean the holder's state and the writer's have parted (a revision it missed or
 * already has, a view it does not hold): it asks again from the snapshot. The others are about
 * the change itself, which no snapshot would make acceptable.
 */
export const RESYNC_REFUSAL_CODES = ['stale', 'out_of_order', 'unknown_view'] as const;

/** What a header that breaks its rules is refused with, at the surface that decides them. */
export const HEADER_RULES_ISSUE = {
  error: 'a panel and a notification have a title, and only a notification has a ttl',
  path: ['surface'],
};

/** What an entry that does not fit what a channel stores is refused with, at the root that makes it large. */
export const ENTRY_FITS_ISSUE = {
  error: 'an entry of a channel is at most 65,536 characters of JSON',
  path: ['root'],
};

/** The same for a patch, whose operations make it large. */
export const PATCH_FITS_ISSUE = {
  error: 'an entry of a channel is at most 65,536 characters of JSON',
  path: ['ops'],
};

/** The field of each container an `append` adds to, by the container's `type`. */
export const APPEND_FIELDS = {
  stack: 'children',
  section: 'children',
  list: 'items',
  table: 'rows',
  log: 'lines',
} as const;

/** What each field takes: components, table rows or log lines. */
export const APPEND_ITEM_KINDS = {
  children: 'component',
  items: 'component',
  rows: 'row',
  lines: 'line',
} as const;

/** The fields a `remove` may take an element out of: the lists of components and a table's rows. */
export const REMOVABLE_FIELDS = ['children', 'items', 'rows'] as const;
