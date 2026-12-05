import { describe, expect, it } from 'vitest';
import {
  viewsChannelEntrySchema,
  viewsSnapshotSchema,
} from '@sheavly/protocol/views/views-channel.validator';
import { applyViewEntry, emptyViews } from '@sheavly/protocol/views/views.utils';
import { readChannel, shapeOf } from '@sheavly/runtime/testing/stored-channels.fake';
import { progressOps, putRequest } from '@sheavly/runtime/testing/views-world.fake';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { say, scriptedConversations } from '../../testing/conversations.fake.js';
import { refusalOf, requestOf, take } from '../../testing/subscription-world.fake.js';

const build = { by: 'extension', extension: 'build' } as const;

/** A kept conversation, and what its views registry holds. */
async function kept() {
  const store = new MemoryConversationStore();
  const { conversations } = scriptedConversations({ store, replies: [say('one')] });
  const id = await conversations.start();
  const registry = conversations.get(id).harness.viewsChannel;

  if (!registry) throw new Error('a kept conversation has a views registry');

  return { store, conversations, id, registry };
}

describe('a conversation’s views channel', () => {
  it('is made by createHarness for a conversation that keeps its channels, and held as one of its own', async () => {
    const { conversations, id, registry } = await kept();
    const harness = conversations.get(id).harness;

    expect(registry.name).toBe('views');
    expect(harness.conversationChannels?.get('views')).toBe(registry);
    expect((await registry.snapshot()).views).toEqual([]);
  });

  it('is stored, opened with the catalogue version, with the entries the registry told', async () => {
    const { store, id, registry, conversations } = await kept();

    registry.put(putRequest());
    registry.patch({ owner: build, key: 'main', ops: progressOps(0.5) });
    await registry.flush();
    await conversations.close(id);

    const entries = await readChannel({ store, id, channel: 'views' });

    expect(shapeOf(entries)).toEqual(['opened s0', 'view_put s1', 'view_patch s2']);
    expect(entries[0]).toMatchObject({ catalogue: { major: 1, minor: 0 } });
    expect(entries.every((entry) => viewsChannelEntrySchema.safeParse(entry).success)).toBe(true);
  });

  it('is the same for a client that starts from the snapshot as for one that replayed the stored channel', async () => {
    const { store, id, registry, conversations } = await kept();

    registry.put(putRequest());
    registry.put(putRequest({ key: 'other', surface: 'status' }));
    registry.patch({ owner: build, key: 'main', ops: progressOps(0.5) });

    const snapshot = await registry.snapshot();

    await conversations.close(id);

    const replayed = (await readChannel({ store, id, channel: 'views' })).reduce((views, entry) => {
      const result = applyViewEntry({ views, entry: viewsChannelEntrySchema.parse(entry) });

      if (!result.ok) throw new Error(`the fold refused an entry: ${result.refusal.code}`);

      return result.views;
    }, emptyViews());

    expect(viewsSnapshotSchema.safeParse(snapshot).success).toBe(true);
    expect(snapshot.views).toHaveLength(2);
    expect(replayed.views).toEqual(snapshot.views);
  });
});

describe('a stored conversation’s views', () => {
  it('reopen with the channel and fold to the state they had when the conversation was closed', async () => {
    const world = await kept();

    world.registry.put(putRequest());
    world.registry.put(putRequest({ key: 'gone' }));
    world.registry.put(putRequest({ owner: { by: 'harness' }, key: 'status', surface: 'status' }));
    world.registry.patch({ owner: build, key: 'main', ops: progressOps(0.25) });
    world.registry.patch({ owner: build, key: 'main', ops: progressOps(0.75) });
    world.registry.remove({ owner: build, key: 'gone' });

    const before = await world.registry.snapshot();

    await world.conversations.close(world.id);

    const second = scriptedConversations({ store: world.store, replies: [say('two')] });

    expect(await second.conversations.reopen(world.id)).toBe(world.id);

    const reopened = second.conversations.get(world.id).harness.viewsChannel;
    const after = await reopened?.snapshot();

    expect(before.views.map(({ key }) => key)).toEqual(['main', 'status']);
    expect(after?.views).toEqual(before.views);
    expect(after?.cursor).toBe(before.cursor);
  });

  it('go on after a reopen: the next entry is numbered after the stored ones, and a patch applies', async () => {
    const world = await kept();

    world.registry.put(putRequest());
    await world.conversations.close(world.id);

    const second = scriptedConversations({ store: world.store, replies: [say('two')] });

    await second.conversations.reopen(world.id);

    const reopened = second.conversations.get(world.id).harness.viewsChannel;

    expect(reopened?.patch({ owner: build, key: 'main', ops: progressOps(1) })).toEqual({
      ok: true,
    });
    await reopened?.flush();

    expect(
      shapeOf(await readChannel({ store: world.store, id: world.id, channel: 'views' })),
    ).toEqual(['opened s0', 'view_put s1', 'view_patch s2']);
  });

  it('are served as a channel of the conversation: from a snapshot, then the entries after it', async () => {
    const { conversations, id, registry } = await kept();

    registry.put(putRequest());

    const subscription = await conversations.subscribe({
      id,
      request: requestOf('views', 'snapshot'),
    });
    const frames = subscription.frames();
    const [first] = await take(frames, 1);
    const start = viewsSnapshotSchema.parse(first);

    registry.put(putRequest({ key: 'later' }));

    const [entry] = await take(frames, 1);

    subscription.close();

    expect(start.views.map(({ key }) => key)).toEqual(['main']);
    expect(viewsChannelEntrySchema.parse(entry)).toMatchObject({
      type: 'view_put',
      key: 'later',
      cursor: `s${String(Number(start.cursor.slice(1)) + 1)}`,
    });
  });

  it('are not served by a host that keeps nothing, as any channel it does not have', async () => {
    const { conversations } = scriptedConversations({ replies: [say('one')] });
    const id = await conversations.start();

    expect(conversations.get(id).harness.viewsChannel).toBeUndefined();
    expect(
      await refusalOf(conversations.subscribe({ id, request: requestOf('views', 'start') })),
    ).toMatchObject({ reason: 'not_found' });
  });
});
