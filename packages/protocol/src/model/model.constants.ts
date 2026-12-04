/**
 * The context sizes every UI offers to pick from, in tokens. They are rounded on purpose: what
 * the agent paces itself by, not any provider's exact window (a 1M model's is a little over).
 * The backend takes any positive size, so a model may have another. `contextWindowLabel` names
 * a size.
 */
export const CONTEXT_WINDOW_CHOICES = [{ size: 300_000 }, { size: 1_000_000 }] as const;

/** The size a model that sets none is told; a host may give a model another. */
export const DEFAULT_CONTEXT_WINDOW = 300_000;

/**
 * The largest context size a model file or request may set, ten times today's largest window: a
 * sanity bound, so a typo can't make the agent think it never needs to pace itself.
 */
export const MAX_CONTEXT_WINDOW = 10_000_000;

/** The most media types a model file may list as taken as they are: a sanity bound. */
export const MAX_NATIVE_MEDIA_TYPES = 32;

/**
 * The fields of a model's file that belong to the envelope (`ModelFile`). An adapter's own fields
 * can't use these names: the rest of the file is its definition.
 */
export const RESERVED_MODEL_FIELDS = [
  'id',
  'name',
  'adapter',
  'pricing',
  'identity',
  'contextWindow',
  'native',
] as const;
