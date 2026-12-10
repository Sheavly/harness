import { endedAs } from '@sheavly/client/testing/frames.fake';
import { DROP } from '@sheavly/client/testing/subscription-server.fake';
import {
  viewPatchFrame,
  viewPutFrame,
  viewRecord,
  viewRemovedFrame,
  viewsSnapshot,
} from '@sheavly/client/testing/views-frames.fake';
import type { SubscribeFrame } from '@sheavly/protocol/subscription/subscription.types';
import { subscribeFrameSchema } from '@sheavly/protocol/subscription/subscription.validator';
import { liveFeed } from './live-feed.fake.js';

/** What a view holds besides its title: the `anchor`, the `surface` or the `title` of a put. */
type Extra = Record<string, unknown>;

type Held = { rev: number; content: string; extra?: Extra };

/**
 * Test-only: a conversation's views channel as a backend serves it to a subscriber: from
 * `snapshot`, the views as they stand and then each entry published after, in order; from a cursor,
 * the entries kept after it. The views are the extension `build`'s, each a stack with one text.
 * Its stream never ends of its own. A fake server's `streamChannels` answers with `follow(from)`.
 */
export function viewsFeed() {
  const live = liveFeed<SubscribeFrame | Error>();
  const held = new Map<string, Held>();
  /** The entries sent so far: the cursor of the one at index `i` is `s(i+1)`. */
  const kept: SubscribeFrame[] = [];

  const publish = (make: (number: number) => SubscribeFrame) => {
    const frame = make(kept.length + 1);

    kept.push(frame);
    live.publish(frame);
  };

  /** What a connection opens with: the views as they stand, or the entries kept after a cursor. */
  function opening(from: string): SubscribeFrame[] {
    const cursor = /^s(\d+)$/.exec(from)?.[1];

    if (cursor !== undefined) return kept.slice(Number(cursor));

    const views = [...held].map(([key, { rev, content, extra }]) => ({
      ...viewRecord({ key, rev, content }),
      ...extra,
    }));

    return [viewsSnapshot({ n: kept.length, views })];
  }

  async function* connection(params: {
    first: SubscribeFrame[];
    after: AsyncGenerator<SubscribeFrame | Error>;
  }): AsyncGenerator<SubscribeFrame> {
    yield* params.first;

    for await (const next of params.after) {
      if (next instanceof Error) throw next;

      yield next;
    }
  }

  /** Puts or patches the view to its next revision, as `frameOf` says it; a put may say more (`extra`). */
  const change =
    (frameOf: typeof viewPutFrame | typeof viewPatchFrame) =>
    (params: { key: string; content: string; extra?: Extra }) => {
      const rev = (held.get(params.key)?.rev ?? 0) + 1;
      const extra = params.extra ?? held.get(params.key)?.extra;

      held.set(params.key, { rev, content: params.content, ...(extra && { extra }) });
      publish((number) =>
        subscribeFrameSchema.parse({
          ...frameOf({ n: number, key: params.key, rev, content: params.content }),
          ...(frameOf === viewPutFrame && extra),
        }),
      );
    };

  return {
    // Subscribed now, so an entry published before the first read is kept, as a connection's is.
    follow: (from: string) => connection({ first: opening(from), after: live.follow() }),
    /** The view `key` put whole, as its first revision or the next one; `extra` adds its anchor, surface or title. */
    put: change(viewPutFrame),
    /** The view `key` patched to its next revision, its title now `content`. */
    patch: change(viewPatchFrame),
    /** The view `key` removed. */
    remove: (key: string) => {
      held.delete(key);
      publish((number) => viewRemovedFrame({ n: number, key }));
    },
    /** Ends the channel `failed`, as it does when its conversation closes. */
    failed: () => live.publish(endedAs({ name: 'views', reason: 'failed' })),
    /** Drops every connection now, as a lost network does. */
    drop: () => live.publish(DROP),
  };
}
