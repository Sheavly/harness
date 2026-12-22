import type {
  ExtensionPresenceOption,
  ExtensionPresenceSource,
  Presence,
  PresenceComponent,
  PresenceListener,
  PresenceSource,
  PresenceSurface,
} from '../ui/ui.types.js';

/** Test-only: a presence of `subscribers` UIs that together draw what is given; none, an empty one. */
export function presenceOf(
  drawn: {
    subscribers?: number;
    surfaces?: readonly PresenceSurface[];
    components?: readonly PresenceComponent[];
    sources?: readonly PresenceSource[];
  } = {},
): Presence {
  return {
    subscribers: drawn.subscribers ?? 0,
    surfaces: new Set(drawn.surfaces),
    components: new Set(drawn.components),
    sources: new Set(drawn.sources),
  };
}

/**
 * Test-only: a source of presence a test drives. `set` makes `presence` the current one and tells
 * every listener of it, as the host does when the aggregate changes; `listeners` is how many are
 * attached now.
 */
export function fakePresenceSource(initial: Presence = presenceOf()) {
  const attached = new Set<PresenceListener>();
  let current = initial;
  const source: ExtensionPresenceSource = {
    snapshot: () => current,
    subscribe: (listener) => {
      attached.add(listener);

      return () => {
        attached.delete(listener);
      };
    },
  };

  const reported: unknown[] = [];

  return {
    source,
    /** What `ExtensionHostOptions.presence` takes: the source, and a reporter that records. */
    option: {
      source,
      report: (error: unknown) => void reported.push(error),
    } satisfies ExtensionPresenceOption,
    /** What the reporter was told, in order. */
    reported,
    set(presence: Presence) {
      current = presence;

      for (const listener of [...attached]) listener(presence);
    },
    listeners: () => attached.size,
  };
}
