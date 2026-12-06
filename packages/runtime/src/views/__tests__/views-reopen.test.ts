import { describe, expect, it } from 'vitest';
import { StoreError } from '@sheavly/core/errors/store.errors';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { shapeOf } from '../../testing/stored-channels.fake.js';
import { conversationId } from '../../testing/stored-conversation.fake.js';
import {
  progressOps,
  putRequest,
  reopenedViewsWorld,
  viewEntriesOf,
  viewsWorld,
} from '../../testing/views-world.fake.js';
import { VIEW_COALESCE_MS } from '../views.constants.js';
import { ViewsRegistry } from '../views-registry.service.js';

const build = { by: 'extension', extension: 'build' } as const;

/** A conversation that put views, patched and removed some, and closed. */
async function closedConversation() {
  const world = viewsWorld();
  const { registry, clock } = world;

  registry.put(putRequest({ key: 'kept' }));
  registry.put(putRequest({ key: 'patched' }));
  registry.put(putRequest({ key: 'gone' }));
  registry.put(putRequest({ owner: { by: 'harness' }, key: 'kept', surface: 'status' }));
  clock.advance(VIEW_COALESCE_MS);
  registry.patch({ owner: build, key: 'patched', ops: progressOps(0.5) });
  clock.advance(VIEW_COALESCE_MS);
  registry.patch({ owner: build, key: 'patched', ops: progressOps(0.75) });
  registry.remove({ owner: build, key: 'gone' });
  await registry.stop();

  return world;
}

describe('a stored conversation’s views channel', () => {
  it('reopens and folds to the state it had when it was closed', async () => {
    const before = await closedConversation();
    const snapshotBefore = await before.registry.snapshot();
    const after = await reopenedViewsWorld(before.store);
    const snapshotAfter = await after.registry.snapshot();

    expect(snapshotBefore.views).toHaveLength(3);
    expect(snapshotAfter.views).toEqual(snapshotBefore.views);
    expect(snapshotAfter.cursor).toBe(snapshotBefore.cursor);
    expect(snapshotAfter.views.map(({ key }) => key)).toEqual(['kept', 'patched', 'kept']);
  });

  it('goes on from the last entry: it opens no second time, and numbers and orders on', async () => {
    const before = await closedConversation();
    const stored = await viewEntriesOf(before);
    const after = await reopenedViewsWorld(before.store);

    after.registry.put(putRequest({ key: 'new' }));

    const entries = await viewEntriesOf(after);

    expect(shapeOf(entries.slice(0, stored.length))).toEqual(shapeOf(stored));
    expect(shapeOf(entries.slice(stored.length))).toEqual([`view_put s${String(stored.length)}`]);
    expect(entries.filter(({ type }) => type === 'opened')).toHaveLength(1);

    const orders = entries.map((entry) => Number(entry.order));

    expect(orders).toEqual([...orders].sort((first, second) => first - second));
    expect(new Set(orders).size).toBe(orders.length);
  });

  it('goes on from the revisions it left: a patch after a reopen applies, a put keeps its placement', async () => {
    const before = await closedConversation();
    const [, patched] = (await before.registry.snapshot()).views;
    const after = await reopenedViewsWorld(before.store);

    expect(after.registry.patch({ owner: build, key: 'patched', ops: progressOps(1) })).toEqual({
      ok: true,
    });
    expect(after.registry.put(putRequest({ key: 'patched', surface: 'status' }))).toEqual({
      ok: true,
    });

    const [, again] = (await after.registry.snapshot()).views;

    expect(again).toMatchObject({ key: 'patched', placedAt: patched?.placedAt });
    expect(again?.rev).toBe((patched?.rev ?? 0) + 2);
  });

  it('stores one that starts empty and reopens with no views', async () => {
    const world = viewsWorld();

    await world.registry.stop();

    const after = await reopenedViewsWorld(world.store);

    expect((await after.registry.snapshot()).views).toEqual([]);
  });

  it('is not served as a stored channel when none was stored: a conversation from before it has none', async () => {
    const resumed = await ViewsRegistry.readStored({
      store: new MemoryConversationStore(),
      id: conversationId,
    });

    expect(resumed).toBeUndefined();
  });

  it('is not gone on from when its log is damaged or ends in closed: it writes nothing and says why', async () => {
    const store = new MemoryConversationStore();
    const log = store.channel({ id: conversationId, channel: 'views' });

    await log.append({
      channel: 'views',
      cursor: 's0',
      at: 1,
      type: 'opened',
      catalogue: { major: 1, minor: 0 },
    });
    await log.append({ channel: 'views', cursor: 's1', at: 2, type: 'closed' });

    const after = await reopenedViewsWorld(store);

    expect(after.failures[0]).toBeInstanceOf(StoreError);
    expect(after.registry.put(putRequest())).toMatchObject({
      ok: false,
      refusal: { code: 'channel_closed' },
    });
  });

  it('is not gone on from when an entry is one its fold refuses', async () => {
    const store = new MemoryConversationStore();
    const log = store.channel({ id: conversationId, channel: 'views' });
    const put = {
      channel: 'views',
      at: 2,
      order: 1,
      type: 'view_put',
      owner: build,
      key: 'main',
      surface: 'status',
      rev: 1,
      root: { type: 'divider' },
    };

    await log.append({
      channel: 'views',
      cursor: 's0',
      at: 1,
      order: 0,
      type: 'opened',
      catalogue: { major: 1, minor: 0 },
    });
    await log.append({ ...put, cursor: 's1' });
    await log.append({ ...put, cursor: 's2', order: 2, rev: 1 });

    const resumed = await ViewsRegistry.readStored({ store, id: conversationId });

    expect(resumed && 'failure' in resumed && resumed.failure).toBeInstanceOf(StoreError);
  });

  // The memory store clones a line recursively, so it cannot hold much deeper than a parse could take.
  it.each([2_000])(
    'is not gone on from, without throwing, when a stored put has data %s levels deep',
    async (depth) => {
      const store = new MemoryConversationStore();
      const log = store.channel({ id: conversationId, channel: 'views' });
      let data: unknown = 1;

      for (let level = 0; level < depth; level += 1) data = [data];

      await log.append({
        channel: 'views',
        cursor: 's0',
        at: 1,
        order: 0,
        type: 'opened',
        catalogue: { major: 1, minor: 0 },
      });
      await log.append({
        channel: 'views',
        cursor: 's1',
        at: 2,
        order: 1,
        type: 'view_put',
        owner: build,
        key: 'main',
        surface: 'status',
        rev: 1,
        root: { type: 'divider' },
        data,
      });

      const resumed = await ViewsRegistry.readStored({ store, id: conversationId });

      expect(resumed && 'failure' in resumed && resumed.failure).toBeInstanceOf(StoreError);
    },
  );

  it('removes the views of every extension on request, as owner-stopped, and keeps the harness’s', async () => {
    const lint = { by: 'extension', extension: 'lint' } as const;
    const before = viewsWorld();

    before.registry.put(putRequest({ key: 'one' }));
    before.registry.put(putRequest({ owner: lint, key: 'two' }));
    before.registry.put(putRequest({ owner: { by: 'harness' }, key: 'own', surface: 'status' }));
    await before.registry.stop();

    const after = await reopenedViewsWorld(before.store, { ownerViews: 1 });

    expect((await after.registry.snapshot()).views).toHaveLength(3);
    expect(after.registry.put(putRequest({ key: 'three' }))).toMatchObject({ ok: false });

    after.registry.removeExtensionOwned();

    const entries = await viewEntriesOf(after);
    const removed = entries.filter(({ type }) => type === 'view_removed');
    const { views } = await after.registry.snapshot();

    expect(removed.map(({ owner, reason }) => ({ owner, reason }))).toEqual([
      { owner: build, reason: 'owner-stopped' },
      { owner: lint, reason: 'owner-stopped' },
    ]);
    expect(views.map(({ owner, key }) => ({ owner, key }))).toEqual([
      { owner: { by: 'harness' }, key: 'own' },
    ]);
    // The views are gone, so the owner's live-view cap is free again (its entry and byte budgets
    // are not: each removal was a written entry).
    expect(after.registry.put(putRequest({ key: 'three' }))).toEqual({ ok: true });
  });

  it('keeps a notification’s ttl running after a reopen, from the reopening', async () => {
    const before = viewsWorld();

    before.registry.put(
      putRequest({ key: 'done', surface: 'notification', title: 'Done', ttl: 5_000 }),
    );
    await before.registry.stop();

    const after = await reopenedViewsWorld(before.store);

    after.clock.advance(4_999);

    expect((await after.registry.snapshot()).views).toHaveLength(1);

    after.clock.advance(1);

    expect((await after.registry.snapshot()).views).toHaveLength(0);
  });
});
