import { RefusedError, StreamEndedError } from '@sheavly/client/errors/client.errors';
import type { ViewsFrameEvent } from '@sheavly/client/views/views.types';
import { watchViews } from '@sheavly/client/views/watch-views.helper';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { AttachedUiCapabilities } from '@sheavly/protocol/subscription/subscription.types';
import type { ChannelViewFeed, WebClient } from './ports.types.js';

/** What the feed does with the one watch it holds, from its start to its end. */
type Following = {
  stop: AbortController;
  /** Asks the server for the snapshot again; set once the watch is open. */
  resync?: () => void;
  /** A snapshot asked for before the watch was open, asked of it as soon as it is. */
  snapshotWanted: boolean;
};

/** A server with no views channel refuses the first connection with `not_found`: that is no failure. */
function isMissingChannel(error: unknown): boolean {
  return error instanceof RefusedError && error.code === 'not_found';
}

/**
 * The views of conversation `id` as the runtime's `ViewFeed`, over the client's `watchViews`. Every
 * runtime that subscribes shares one watch: it starts with the first and is aborted with the last,
 * so a runtime made again for another width class asks the running watch for its snapshot and is
 * filled from it. What reaches a runtime has passed the client's schemas; the runtime checks it
 * again before it draws anything. With `capabilities` the watch is that of a UI that draws more than the
 * transcript, and counts as one for the extensions.
 *
 * A failure (the watch could not open, or it ended: a closed conversation, a channel that ended
 * `completed` (a `StreamEndedError`), a lost stream, too many resyncs) is told to `onFailure` once. The feed then stays quiet for good: it delivers nothing
 * more and a later subscriber starts no new watch. A server that has no views channel ends the
 * feed in the same way without a failure. Leaving, by the last unsubscribe, is never a failure.
 */
export function viewFeedOf(params: {
  client: WebClient;
  id: ConversationId;
  onFailure: (error: unknown) => void;
  /** What this page draws, told to the server so an extension knows which UIs are attached. */
  capabilities?: AttachedUiCapabilities;
}): ChannelViewFeed {
  const { client, id, onFailure, capabilities } = params;
  const listeners = new Set<(event: ViewsFrameEvent) => void>();
  let following: Following | undefined;
  let finished = false;

  function openWatch(): void {
    const mine: Following = { stop: new AbortController(), snapshotWanted: false };
    const isCurrent = () => following === mine && !mine.stop.signal.aborted;
    // A watch that ends after it was left is heard here too, and ignored.
    const end = (error: unknown) => {
      if (!isCurrent()) return;

      following = undefined;
      finished = true;

      if (!isMissingChannel(error)) onFailure(error);
    };
    const hand = (event: ViewsFrameEvent) => {
      if (isCurrent()) for (const listener of [...listeners]) listener(event);
    };

    following = mine;
    watchViews({
      client,
      id,
      onChange: () => undefined,
      onFrame: hand,
      signal: mine.stop.signal,
      ...(capabilities && { capabilities }),
    }).then((watched) => {
      // First, so a watch dropped while it opened still has its end heard. `ended` resolves when
      // the channel ends `completed` (a conversation that closed) or when we aborted: while the
      // watch is still the current one it was not us, and no new view can come.
      watched.ended.then(() => {
        end(new StreamEndedError());
      }, end);

      if (!isCurrent()) return;

      mine.resync = watched.resync;

      if (mine.snapshotWanted) watched.resync();
    }, end);
  }

  function requestSnapshot(): void {
    if (following?.resync) following.resync();
    else if (following) following.snapshotWanted = true;
  }

  return {
    subscribe(listener) {
      const mine = (event: ViewsFrameEvent) => listener(event);

      listeners.add(mine);

      if (following) requestSnapshot();
      else if (!finished) openWatch();

      return () => {
        listeners.delete(mine);

        if (listeners.size > 0) return;

        following?.stop.abort();
        following = undefined;
      };
    },
    requestSnapshot,
  };
}
