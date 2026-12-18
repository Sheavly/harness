import { endedAs } from '@sheavly/client/testing/frames.fake';
import {
  viewPatchFrame,
  viewPutFrame,
  viewRecord,
  viewRemovedFrame,
  viewsSnapshot,
} from '@sheavly/client/testing/views-frames.fake';
import type { SubscribeFrame } from '@sheavly/protocol/subscription/subscription.types';
import { subscribeFrameSchema } from '@sheavly/protocol/subscription/subscription.validator';
import { scriptedChannels } from './scripted-channels.fake.js';
import type { ScriptedConnection } from './testing.types.js';

type Held = { rev: number; content: string; root?: unknown; owner?: object };

/**
 * Test-only: a conversation whose views channel the test writes: `put`, `patch` and `remove` tell
 * every open connection and are kept, so a connection opened later (a resync, a second runtime)
 * starts from the views as they stand, as the real channel's snapshot does. Each view is the
 * extension `build`'s: a stack with one text, which is its title.
 */
export function scriptedViews(params: Parameters<typeof scriptedChannels>[0] = {}) {
  const held = new Map<string, Held>();
  const open: ScriptedConnection[] = [];
  /** Connections whose snapshot is kept back until the test lets it go. */
  const waiting: ScriptedConnection[] = [];
  let entries = 0;
  let holding = false;
  const sendSnapshot = (connection: ScriptedConnection) => {
    connection.push(
      viewsSnapshot({
        n: entries,
        views: [...held].map(([key, { rev, content, root, owner }]) => ({
          ...viewRecord({ key, rev, content }),
          ...(root !== undefined && { root }),
          ...(owner && { owner }),
        })),
      }),
    );
  };
  const channels = scriptedChannels({
    ...params,
    onOpen: (connection) => {
      params.onOpen?.(connection);

      if (connection.channel !== 'views') return;

      open.push(connection);

      if (holding) waiting.push(connection);
      else sendSnapshot(connection);
    },
  });
  const tell = (frame: SubscribeFrame) => {
    for (const connection of open) if (!connection.aborted) connection.push(frame);
  };
  const change =
    (frameOf: typeof viewPutFrame | typeof viewPatchFrame) => (view: Held & { key: string }) => {
      entries += 1;
      held.set(view.key, { rev: view.rev, content: view.content });
      tell(frameOf({ n: entries, ...view }));
    };

  return {
    ...channels,
    /** The connections to the views channel, in the order they opened. */
    viewsConnections: () => channels.connections.filter(({ channel }) => channel === 'views'),
    /** The view `key` put whole at revision `rev`, its title `content`. */
    put: change(viewPutFrame),
    /**
     * The view `key` put whole at revision `rev` with `root` as its tree, as an extension would
     * write it, or as the harness would when `owner` is `{ by: 'harness' }` (the server stamps it).
     */
    putRoot: (view: { key: string; rev: number; root: unknown; owner?: object }) => {
      entries += 1;
      held.set(view.key, {
        rev: view.rev,
        content: '',
        root: view.root,
        ...(view.owner && { owner: view.owner }),
      });
      tell(
        subscribeFrameSchema.parse({
          ...viewPutFrame({ n: entries, key: view.key, rev: view.rev, content: '' }),
          root: view.root,
          ...(view.owner && { owner: view.owner }),
        }),
      );
    },
    /** The view `key` patched to revision `rev`, its title now `content`. */
    patch: change(viewPatchFrame),
    remove: (key: string) => {
      entries += 1;
      held.delete(key);
      tell(viewRemovedFrame({ n: entries, key }));
    },
    /** From now on a connection is sent its snapshot only when `releaseSnapshots` says: a slow server. */
    holdSnapshots: () => {
      holding = true;
    },
    /** Sends the snapshots kept back, and the next connections theirs at once. */
    releaseSnapshots: () => {
      holding = false;

      for (const connection of waiting.splice(0)) sendSnapshot(connection);
    },
    /** Ends the channel `failed`, as it does when its conversation closes. */
    failed: () => tell(endedAs({ name: 'views', reason: 'failed' })),
  };
}
