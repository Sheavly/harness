import { createUiRuntime } from '../runtime/runtime.helper.js';
import type { ViewFeed, ViewFeedEvent } from '../runtime/runtime.types.js';

/**
 * A feed that delivers `events`, in order, to whoever subscribes, the moment it subscribes: what a
 * conformance fixture is fed to a runtime with. A request for the snapshot answers nothing, since
 * a fixture holds the snapshot it wants delivered among its events.
 */
export function replayFeed(events: readonly ViewFeedEvent[]): ViewFeed {
  return {
    subscribe(listener) {
      for (const event of events) listener(event);

      return () => undefined;
    },
    requestSnapshot: () => undefined,
  };
}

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
