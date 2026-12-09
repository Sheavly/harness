import type { ViewsFrameEvent } from '@sheavly/client/views/views.types';
import { RefusedError } from '@sheavly/client/errors/client.errors';
import type { ViewFeed } from '@sheavly/ui-runtime/runtime/runtime.types';
import type { ViewsWatch, ViewsWatcher } from './client.types.js';

/** One following of the views: it lives while anyone listens, and its callbacks die with it. */
type Following = {
  stop: AbortController;
  watch?: ViewsWatch;
  /** A snapshot asked for before the watch resolved, asked of it once it does. */
  requested: boolean;
};

/**
 * The views of a conversation as the UI runtime's `ViewFeed` port, over the client's views watch.
 * Any number of subscribers share one watch, which starts with the first and is aborted with the
 * last (a later subscriber starts a new one). A subscriber that joins a running watch asks for
 * the snapshot, so it starts from the views as they are: every subscriber is then sent that
 * snapshot, which changes nothing for one that holds the same views. This is how a runtime made
 * again for another width class is filled.
 *
 * `onFailure` hears a failure once in the feed's life: the watch could not start (any refusal but
 * `not_found`) or `ended` rejected (a closed conversation, a lost stream, too many resyncs). The
 * feed then stays empty and quiet: it delivers nothing more, a later subscriber starts no new
 * watch and asks for nothing, so a screen made again for another width does not tell it again.
 * Leaving is never a failure. A backend that has no views channel refuses the first connection with
 * `not_found`: the feed stays empty and quiet in the same way, `onUnsupported` is told, and it
 * does not try again.
 */
export function viewFeedOf(params: {
  watch: ViewsWatcher;
  onFailure: (error: unknown) => void;
  onUnsupported?: () => void;
}): ViewFeed {
  const { watch, onFailure, onUnsupported } = params;
  const listeners = new Set<(event: ViewsFrameEvent) => void>();
  let following: Following | undefined;
  let unsupported = false;
  let failed = false;

  function start(): void {
    const mine: Following = { stop: new AbortController(), requested: false };
    const isCurrent = () => following === mine && !mine.stop.signal.aborted;
    // Also the way a watch that ended after it was dropped is heard and ignored.
    const fail = (error: unknown) => {
      if (!isCurrent()) return;

      following = undefined;
      failed = true;
      onFailure(error);
    };

    following = mine;
    watch({
      onFrame: (event) => {
        if (isCurrent()) for (const listener of [...listeners]) listener(event);
      },
      signal: mine.stop.signal,
    }).then(
      (watched) => {
        // Before anything returns: a watch dropped while it started still ends, and a rejection
        // nobody caught is an unhandled one. The end of the views is told, not retried here;
        // aborting on leaving is no failure.
        watched.ended.catch(fail);

        if (!isCurrent()) return;

        mine.watch = watched;

        if (mine.requested) watched.resync();
      },
      (caughtError: unknown) => {
        if (!isCurrent()) return;

        if (caughtError instanceof RefusedError && caughtError.code === 'not_found') {
          unsupported = true;
          following = undefined;
          onUnsupported?.();

          return;
        }

        fail(caughtError);
      },
    );
  }

  function askForSnapshot(): void {
    if (following?.watch) following.watch.resync();
    else if (following) following.requested = true;
  }

  return {
    subscribe(listener) {
      const mine = (event: ViewsFrameEvent) => listener(event);

      listeners.add(mine);

      if (following) askForSnapshot();
      else if (!unsupported && !failed) start();

      return () => {
        listeners.delete(mine);

        if (listeners.size > 0) return;

        following?.stop.abort();
        following = undefined;
      };
    },
    requestSnapshot: askForSnapshot,
  };
}
