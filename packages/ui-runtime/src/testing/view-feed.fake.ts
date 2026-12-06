import { createUiRuntime } from '../runtime/runtime.helper.js';
import type { ViewFeed, ViewFeedEvent } from '../runtime/runtime.types.js';

/**
 * A feed a test drives by hand: `emit` delivers an event to whoever is subscribed, `listening`
 * says how many are (a leaked subscription shows as one that stays), and `snapshotRequests` counts
 * how often the runtime asked for the snapshot again. `deliverOnSubscribe` is what a source sends
 * the moment it is subscribed to, as the real one sends the snapshot first.
 */
export function fakeViewFeed(params: { deliverOnSubscribe?: ViewFeedEvent[] } = {}) {
  const listeners = new Set<(event: ViewFeedEvent) => void>();
  let requests = 0;

  const feed: ViewFeed = {
    subscribe(listener) {
      listeners.add(listener);

      for (const event of params.deliverOnSubscribe ?? []) listener(event);

      return () => {
        listeners.delete(listener);
      };
    },
    requestSnapshot() {
      requests += 1;
    },
  };

  return {
    feed,
    emit: (event: ViewFeedEvent) => {
      for (const listener of [...listeners]) listener(event);
    },
    listening: () => listeners.size,
    snapshotRequests: () => requests,
  };
}

/** A runtime on a hand-driven feed, core components and the transcript only. */
export function startFakeRuntime() {
  const driver = fakeViewFeed();
  const runtime = createUiRuntime({
    feed: driver.feed,
    capabilities: { components: [], surfaces: [] },
  });

  return { ...driver, runtime };
}
