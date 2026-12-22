/** The most issues one `ExtensionUiError` carries, as many as one view validation reports. */
export const MAX_UI_ISSUES = 20;

/**
 * The most `onPresence` listeners one extension holds at once, so one that registers without
 * stopping cannot make every change of presence cost without bound; the one past it is refused as
 * `budget-exceeded`, and a stop frees a slot.
 */
export const MAX_PRESENCE_LISTENERS = 32;

/** How long a notification stays when `notify` is not given a `ttl`: ten seconds. */
export const DEFAULT_NOTIFY_TTL_MS = 10_000;

/** The key of the views `notify` puts, followed by a count that never repeats within an extension's run. */
export const NOTIFY_KEY_PREFIX = 'notify-';

/** The most authored levels the declared-use walk descends: far below a hostile nesting, above any view. */
export const MAX_AUTHORED_WALK_DEPTH = 64;

/** The most items one `append` carries, as the protocol's `MAX_APPEND_ITEMS`. */
export const MAX_APPEND_ITEMS_PER_CALL = 200;

/**
 * What the host refuses a view for beyond the wire contract: a use its manifest does not declare,
 * a surface that cannot carry the view, a button that needs a `confirm`, a source that is not the
 * extension's own.
 */
export const HOST_UI_ISSUE_CODES = [
  'undeclared_action',
  'undeclared_view_kind',
  'undeclared_surface',
  'undeclared_stream',
  'proposed_not_opted_in',
  'source_not_owned',
  'surface_constraint',
  'danger_without_confirm',
] as const;

/** The issue codes that say a view uses what the manifest does not declare or the extension does not own. */
export const UNDECLARED_ISSUE_CODES: readonly string[] = [
  'undeclared_action',
  'undeclared_view_kind',
  'undeclared_surface',
  'undeclared_stream',
  'proposed_not_opted_in',
  'source_not_owned',
];

/** The refusals of the registry that mean an owner's budget or limit is spent. */
export const BUDGET_REFUSAL_CODES: readonly string[] = [
  'budget_exceeded',
  'too_many_views',
  'too_many_owner_views',
];

/** The members `context.ui.put` takes; any other is refused, so a misspelt or spoofed one is loud. */
export const PUT_FIELD_NAMES: readonly string[] = [
  'key',
  'kind',
  'surface',
  'anchor',
  'title',
  'ttl',
  'view',
];

/** The members `context.ui.notify` takes; any other is refused. */
export const NOTIFY_FIELD_NAMES: readonly string[] = ['title', 'body', 'tone', 'ttl'];

/** A member name short and plain enough to name in an issue path; any other is reported at `root`. */
export const PLAIN_FIELD_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,31}$/;

/** The characters a path may hold in an error message: ids, field names, indexes and dots. */
export const SAFE_PATH_CHARACTERS = /[^A-Za-z0-9_.-]/g;

/** The most characters of one path an error message quotes. */
export const MAX_QUOTED_PATH_CHARS = 120;

/** The most issues an error message lists; the rest are on `issues`. */
export const MAX_LISTED_ISSUES = 5;
