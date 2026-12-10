import { RefusedError } from '@sheavly/client/errors/client.errors';
import type { ViewsFrameEvent } from '@sheavly/client/views/views.types';
import {
  entryEvent,
  patchEntry,
  putEntry,
  removedEntry,
} from '@sheavly/ui-runtime/testing/view-entries.fake';
import type { ViewsWatcher } from '../client/client.types.js';

/**
 * Test-only: the `ViewsWatcher` a screen follows a conversation's views with, driven by hand: each
 * call is a watch the test sends views to (`put`, `patch`, `remove`), ends (`lose`) or that the
 * backend refuses (`unsupported`: it has no views channel). Any owner, surface and root can be put,
 * so a test sends a status view or a hostile one.
 */
export function fakeViewsWatcher(params: { unsupported?: boolean } = {}) {
  const frames: ((event: ViewsFrameEvent) => void)[] = [];
  const ends: ((error: unknown) => void)[] = [];
  let position = 0;
  const next = () => (position += 1);
  const send = (entry: unknown) => {
    const event = entryEvent(entry) as ViewsFrameEvent;

    for (const frame of frames) frame(event);
  };
  const watch: ViewsWatcher = ({ onFrame }) => {
    if (params.unsupported) {
      return Promise.reject(
        new RefusedError({ status: 404, code: 'not_found', message: 'no views' }),
      );
    }

    frames.push(onFrame);

    return Promise.resolve({
      ended: new Promise<void>((_resolve, reject) => ends.push(reject)),
      resync: () => undefined,
    });
  };

  return {
    watch,
    watches: () => frames.length,
    /** The view `key` put (a first revision, or the next when `rev` is given). */
    put: (view: {
      root: unknown;
      key?: string;
      rev?: number;
      owner?: string;
      surface?: string;
      extra?: Record<string, unknown>;
    }) => send(putEntry({ ...view, rev: view.rev ?? 1, position: next(), order: next() })),
    patch: (view: { ops: unknown[]; rev: number; key?: string; owner?: string }) =>
      send(patchEntry({ ...view, position: next() })),
    remove: (key = 'main', owner?: string) =>
      send(removedEntry({ key, position: next(), ...(owner && { owner }) })),
    /** Ends every watch as a lost stream does. */
    lose: (error: unknown) => {
      for (const end of ends) end(error);
    },
  };
}
