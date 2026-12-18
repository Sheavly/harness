import { endedAs } from '@sheavly/client/testing/frames.fake';
import {
  viewPatchFrame,
  viewPutFrame,
  viewRecord,
  viewRemovedFrame,
  viewsSnapshot,
} from '@sheavly/client/testing/views-frames.fake';
import type { SubscribeFrame } from '@sheavly/protocol/subscription/subscription.types';
import { scriptedChannels } from './scripted-channels.fake.js';
import type { ScriptedConnection } from './testing.types.js';

type Held = { rev: number; content: string };

/**
 * Test-only: a conversation whose views channel the test writes: `put`, `patch` and `remove` tell
 * every open connection and are kept, so a connection opened later (a resync, a second runtime)
 * starts from the views as they stand, as the real channel's snapshot does. Each view is the
 * extension `build`'s: a stack with one text, which is its title.
 */
export function scriptedViews(params: Parameters<typeof scriptedChannels>[0] = {}) {
  const held = new Map<string, Held>();
  const open: ScriptedConnection[] = [];
  let entries = 0;
  const channels = scriptedChannels({
    ...params,
    onOpen: (connection) => {
      params.onOpen?.(connection);

      if (connection.channel !== 'views') return;

      open.push(connection);
      connection.push(
        viewsSnapshot({
          n: entries,
          views: [...held].map(([key, { rev, content }]) => viewRecord({ key, rev, content })),
        }),
      );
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
    /** The view `key` patched to revision `rev`, its title now `content`. */
    patch: change(viewPatchFrame),
    remove: (key: string) => {
      entries += 1;
      held.delete(key);
      tell(viewRemovedFrame({ n: entries, key }));
    },
    /** Ends the channel `failed`, as it does when its conversation closes. */
    failed: () => tell(endedAs({ name: 'views', reason: 'failed' })),
  };
}
