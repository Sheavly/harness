import { describe, expect, it } from 'vitest';
import {
  viewsChannelEntrySchema,
  viewsSnapshotSchema,
} from '@sheavly/protocol/views/views-channel.validator';
import { applyViewEntry } from '@sheavly/protocol/views/views.utils';
import type { ViewsState } from '@sheavly/protocol/views/views.types';
import { progressOps, putRequest } from '@sheavly/runtime/testing/views-world.fake';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { SubscriptionError } from '../../errors/subscription.errors.js';
import { say, scriptedConversations } from '../../testing/conversations.fake.js';
import { refusalOf, requestOf, take } from '../../testing/subscription-world.fake.js';

const build = { by: 'extension', extension: 'build' } as const;

/** A host on `store` (a new one unless given), and a conversation it has started. */
async function hostOn(store = new MemoryConversationStore()) {
  const { conversations } = scriptedConversations({ store, replies: [say('one')] });
  const id = await conversations.start();

  return { store, conversations, id };
}

/** The views registry of a conversation of `host`. */
function viewsOf(host: Awaited<ReturnType<typeof hostOn>>) {
  const registry = host.conversations.get(host.id).harness.viewsChannel;

  if (!registry) throw new Error('a kept conversation has a views registry');

  return registry;
}

/** Subscribes to the views of a conversation, from `from`. */
const watching = (host: Awaited<ReturnType<typeof hostOn>>, from: string) =>
  host.conversations.subscribe({ id: host.id, request: requestOf('views', from) });

/** Puts one view in the conversation and gives the cursor its snapshot covers up to. */
async function cursorAfterOnePut(host: Awaited<ReturnType<typeof hostOn>>) {
  viewsOf(host).put(putRequest());

  const subscription = await watching(host, 'snapshot');
  const [snapshot] = await take(subscription.frames(), 1);

  subscription.close();

  return viewsSnapshotSchema.parse(snapshot).cursor;
}

/** The entry a frame is, as the contract reads it. */
const entryOf = (frame: unknown) => viewsChannelEntrySchema.parse(frame);

/** The number a cursor `s<n>` counts. */
const positionOf = (cursor: string) => Number(cursor.slice(1));

describe('a subscriber that asks for the views from their snapshot', () => {
  it('gets the snapshot, then each later entry in the order it was written, by cursor and none twice', async () => {
    const host = await hostOn();
    const registry = viewsOf(host);

    registry.put(putRequest());

    const subscription = await watching(host, 'snapshot');
    const frames = subscription.frames();
    const [first] = await take(frames, 1);
    const start = viewsSnapshotSchema.parse(first);

    registry.put(putRequest({ key: 'second' }));
    registry.remove({ owner: build, key: 'second' });
    // A patch is written when its coalescing window ends, so it comes after the removal told first.
    registry.patch({ owner: build, key: 'main', ops: progressOps(0.5) });

    const entries = (await take(frames, 3)).map(entryOf);

    subscription.close();

    expect(entries.map(({ type }) => type)).toEqual(['view_put', 'view_removed', 'view_patch']);
    expect(entries.map(({ cursor }) => positionOf(cursor))).toEqual([
      positionOf(start.cursor) + 1,
      positionOf(start.cursor) + 2,
      positionOf(start.cursor) + 3,
    ]);

    const folded = entries.reduce<ViewsState>(
      (views, entry) => {
        const result = applyViewEntry({ views, entry });

        if (!result.ok) throw new Error(`the fold refused an entry: ${result.refusal.code}`);

        return result.views;
      },
      { views: start.views },
    );

    expect(folded.views).toEqual((await registry.snapshot()).views);
  });
});

describe('a subscriber that resumes the views by cursor after a drop', () => {
  it('gets the entries after its cursor and no entry at or before it', async () => {
    const host = await hostOn();
    const registry = viewsOf(host);

    registry.put(putRequest());

    const first = await watching(host, 'snapshot');
    const [snapshot] = await take(first.frames(), 1);
    const cursor = viewsSnapshotSchema.parse(snapshot).cursor;

    first.close();
    registry.put(putRequest({ key: 'while-away' }));
    registry.patch({ owner: build, key: 'main', ops: progressOps(0.75) });
    // A snapshot writes what a view is owed first, so the patch is stored before the resume.
    await registry.snapshot();

    const second = await watching(host, cursor);
    const heard = await take(second.frames(), 3);

    second.close();

    const entries = heard.slice(0, 2).map(entryOf);

    expect(entries.map(({ type, cursor: at }) => [type, positionOf(at)])).toEqual([
      ['view_put', positionOf(cursor) + 1],
      ['view_patch', positionOf(cursor) + 2],
    ]);
    expect(heard[2]).toEqual({
      type: 'replayed',
      channel: 'views',
      cursor: entries[1]?.cursor,
    });
  });

  it('gets nothing but the end of the replay when it asks from the newest entry', async () => {
    const host = await hostOn();
    const resumed = await watching(host, await cursorAfterOnePut(host));
    const [first] = await take(resumed.frames(), 1);

    resumed.close();

    expect(first).toEqual({ type: 'replayed', channel: 'views' });
  });

  it('is refused as cursor_out_of_range for a cursor the channel does not hold, as every channel refuses it', async () => {
    const host = await hostOn();
    const past = `s${String(positionOf(await cursorAfterOnePut(host)) + 1)}`;
    const treeRefusal = await refusalOf(
      host.conversations.subscribe({ id: host.id, request: requestOf('tree', 's999') }),
    );

    for (const from of ['s999', past]) {
      const refusal = await refusalOf(watching(host, from));

      expect(refusal).toBeInstanceOf(SubscriptionError);
      expect(refusal).toMatchObject({ reason: 'cursor_out_of_range' });
      expect(refusal).toMatchObject({ reason: (treeRefusal as SubscriptionError).reason });
    }
  });
});

describe('the views of a stored conversation', () => {
  it('are served from its files once it is reopened: the snapshot it had, then the entries that follow it', async () => {
    const first = await hostOn();
    const registry = viewsOf(first);

    registry.put(putRequest());
    registry.put(putRequest({ owner: { by: 'harness' }, key: 'status', surface: 'status' }));
    registry.patch({ owner: build, key: 'main', ops: progressOps(0.25) });

    const before = await registry.snapshot();

    await first.conversations.close(first.id);

    const second = scriptedConversations({ store: first.store, replies: [say('two')] });

    expect(await refusalOf(watching(first, 'snapshot'))).toMatchObject({ reason: 'not_found' });
    expect(await second.conversations.reopen(first.id)).toBe(first.id);

    const subscription = await second.conversations.subscribe({
      id: first.id,
      request: requestOf('views', 'snapshot'),
    });
    const frames = subscription.frames();
    const [snapshot] = await take(frames, 1);
    const served = viewsSnapshotSchema.parse(snapshot);

    second.conversations
      .get(first.id)
      .harness.viewsChannel?.put(putRequest({ key: 'after-reopen' }));

    const [next] = await take(frames, 1);

    subscription.close();

    expect(served.views).toEqual(before.views);
    expect(served.cursor).toBe(before.cursor);
    expect(entryOf(next)).toMatchObject({
      type: 'view_put',
      key: 'after-reopen',
      cursor: `s${String(positionOf(before.cursor) + 1)}`,
    });
  });

  it('are an empty snapshot, at the opening entry, for a conversation that has none', async () => {
    const host = await hostOn();
    const subscription = await watching(host, 'snapshot');
    const [first] = await take(subscription.frames(), 1);

    subscription.close();

    expect(viewsSnapshotSchema.parse(first)).toMatchObject({ views: [], cursor: 's0' });
  });
});

describe('the views a conversation serves', () => {
  it('are its own: a subscriber to one conversation never hears the views of another', async () => {
    const store = new MemoryConversationStore();
    const { conversations } = scriptedConversations({ store, replies: [say('one')] });
    const ours = await conversations.start();
    const other = await conversations.start();
    const registryOf = (id: typeof ours) => conversations.get(id).harness.viewsChannel;

    registryOf(ours)?.put(putRequest({ key: 'ours' }));
    registryOf(other)?.put(putRequest({ key: 'theirs' }));

    const subscription = await conversations.subscribe({
      id: ours,
      request: requestOf('views', 'snapshot'),
    });
    const frames = subscription.frames();
    const [first] = await take(frames, 1);

    registryOf(other)?.put(putRequest({ key: 'theirs-later' }));
    registryOf(ours)?.put(putRequest({ key: 'ours-later' }));

    const [next] = await take(frames, 1);

    subscription.close();

    expect(viewsSnapshotSchema.parse(first).views.map(({ key }) => key)).toEqual(['ours']);
    expect(entryOf(next)).toMatchObject({ type: 'view_put', key: 'ours-later' });
  });
});
