import type { ViewsFrameEvent } from '@sheavly/client/views/views.types';
import {
  viewPutEntrySchema,
  viewsChannelEntrySchema,
  viewsSnapshotSchema,
} from '@sheavly/protocol/views/views-channel.validator';
import type { ChannelViewFeed } from '../ports/ports.types.js';

/**
 * Test-only: the views channel as a feed a test writes: it hands on what `send` is given to every
 * listener, and counts who listens and how many snapshots were asked of it. Every frame it makes is
 * parsed with the contract's schema, so a test cannot send what the server could not.
 */
export function channelViewsFrames() {
  const listeners = new Set<(event: ViewsFrameEvent) => void>();
  let requested = 0;
  const feed: ChannelViewFeed = {
    subscribe: (listener) => {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
    requestSnapshot: () => {
      requested += 1;
    },
  };
  const textRoot = { type: 'text', content: 'from an extension' };

  return {
    feed,
    subscribed: () => listeners.size,
    snapshotsRequested: () => requested,
    send: (event: ViewsFrameEvent) => {
      for (const listener of [...listeners]) listener(event);
    },
    /** A snapshot of the extension views with these keys, each placed at 3. */
    snapshotOf: (keys: string[]) =>
      viewsSnapshotSchema.parse({
        channel: 'views',
        cursor: 's5',
        at: 5,
        type: 'snapshot',
        views: keys.map((key) => ({
          owner: { by: 'extension', extension: 'demo' },
          key,
          surface: 'transcript',
          rev: 1,
          root: textRoot,
          placedAt: 3,
        })),
      }),
    /** The channel starting over. */
    openedEntry: () =>
      viewsChannelEntrySchema.parse({
        channel: 'views',
        cursor: 's0',
        at: 9,
        type: 'opened',
        catalogue: { major: 1, minor: 0 },
      }),
    /** An extension's view put at `rev`. */
    putEntry: (params: { key: string; rev: number }) =>
      viewPutEntrySchema.parse({
        channel: 'views',
        cursor: 's6',
        at: 6,
        order: 4,
        type: 'view_put',
        owner: { by: 'extension', extension: 'demo' },
        key: params.key,
        surface: 'transcript',
        rev: params.rev,
        root: textRoot,
      }),
  };
}
