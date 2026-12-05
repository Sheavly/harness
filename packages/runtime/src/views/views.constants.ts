/** The window in which changes to one view are merged into one written entry, in milliseconds. */
export const VIEW_COALESCE_MS = 100;

/** The most view entries one owner may have written to one conversation. */
export const MAX_OWNER_VIEW_ENTRIES = 20_000;

/** The most bytes the view entries one owner has written to one conversation may hold together: 32 MiB. */
export const MAX_OWNER_VIEW_BYTES = 33_554_432;

/** The most live views one owner may hold in one conversation. */
export const MAX_OWNER_LIVE_VIEWS = 32;

/** Stands in for the place and time the channel gives an entry while it is checked: only its shape is read. */
export const CHECKED_STAMP = { position: 0, at: 0 };

/** What the views registry refuses a change with, besides the protocol's own refusals. */
export const REGISTRY_REFUSAL_CODES = [
  'budget_exceeded',
  'too_many_owner_views',
  'channel_closed',
] as const;
