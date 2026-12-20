import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { describe, expect, it } from 'vitest';
import { fullUi, heardFrom, notifyingUi, viewsRequest } from '../../testing/presence-world.fake.js';
import { ranOnePrompt } from '../../testing/stored-conversation.fake.js';
import { PausedReads, refusalOf, requestOf, rest } from '../../testing/subscription-world.fake.js';

/** A kept conversation that ran a prompt, its harness and what its presence tells from now on. */
async function kept(store: MemoryConversationStore = new MemoryConversationStore()) {
  const { id, conversations } = await ranOnePrompt(store);
  const { presence } = conversations.get(id).harness;

  return { id, conversations, presence, ...heardFrom(presence) };
}

type Kept = Awaited<ReturnType<typeof kept>>;

const follow = (world: Kept, request = viewsRequest()) =>
  world.conversations.subscribe({ id: world.id, request });

describe('the presence of a conversation, from its subscriptions', () => {
  it('counts a UI that follows the views channel once its subscription has opened, with what it says it draws', async () => {
    const world = await kept();
    const subscription = await follow(world, viewsRequest(fullUi()));

    expect(world.heard).toEqual([
      { subscribers: 1, surfaces: ['panel', 'prompt'], components: ['media'], sources: ['frames'] },
    ]);
    subscription.close();
  });

  it('follows two UIs: both attach, one drops, the other drops, each change told once', async () => {
    const world = await kept();
    const first = await follow(world, viewsRequest(fullUi()));
    const second = await follow(world, viewsRequest(notifyingUi()));

    expect(world.presence.snapshot().subscribers).toBe(2);
    expect([...world.presence.snapshot().surfaces].sort()).toEqual([
      'notification',
      'panel',
      'prompt',
    ]);

    first.close();

    expect(world.heard.at(-1)).toEqual({
      subscribers: 1,
      surfaces: ['notification'],
      components: ['chart'],
      sources: ['node-entries'],
    });

    second.close();

    expect(world.heard.at(-1)).toEqual({
      subscribers: 0,
      surfaces: [],
      components: [],
      sources: [],
    });
    expect(world.heard).toHaveLength(4);
  });

  it('counts a UI that sent no capabilities as transcript-only: a subscriber that adds to no set', async () => {
    const world = await kept();
    const subscription = await follow(world);

    expect(world.heard).toEqual([{ subscribers: 1, surfaces: [], components: [], sources: [] }]);
    subscription.close();
  });

  it('does not count a request that does not follow the views channel', async () => {
    const world = await kept();
    const subscription = await follow(world, requestOf('tree', 'now'));

    expect(world.presence.snapshot().subscribers).toBe(0);
    expect(world.heard).toEqual([]);
    subscription.close();
  });

  it('never counts a request that is refused, not even for a moment', async () => {
    const world = await kept();
    const refused = await refusalOf(follow(world, viewsRequest(fullUi(), [['agent-9', 'start']])));

    expect(refused).toMatchObject({ reason: 'not_found' });
    expect(world.heard).toEqual([]);
    expect(world.presence.snapshot().subscribers).toBe(0);
  });

  it('never counts a request whose client had already left', async () => {
    const world = await kept();
    const refused = await refusalOf(
      world.conversations.subscribe({
        id: world.id,
        request: viewsRequest(fullUi()),
        signal: AbortSignal.abort(),
      }),
    );

    expect(refused).toBeDefined();
    expect(world.heard).toEqual([]);
  });

  it('never counts a request whose client leaves while its history is being read', async () => {
    const store = new PausedReads('after');
    const world = await kept(store);
    const leaving = new AbortController();
    const opening = refusalOf(
      world.conversations.subscribe({
        id: world.id,
        request: viewsRequest(fullUi(), [], 'start'),
        signal: leaving.signal,
      }),
    );

    await store.reading.promise;
    expect(world.presence.snapshot().subscribers).toBe(0);

    leaving.abort();
    store.release();

    expect(await opening).toBeDefined();
    expect(world.presence.snapshot().subscribers).toBe(0);
    expect(world.heard).toEqual([]);
  });

  it('gives a UI back once, whatever the number of times its subscription is closed', async () => {
    const world = await kept();
    const first = await follow(world, viewsRequest(fullUi()));
    const second = await follow(world, viewsRequest(fullUi()));

    first.close();
    first.close();

    expect(world.presence.snapshot().subscribers).toBe(1);
    second.close();
    expect(world.presence.snapshot().subscribers).toBe(0);
  });

  it('gives a UI back when the conversation closes and its frames have ended', async () => {
    const world = await kept();
    const subscription = await follow(world, viewsRequest(fullUi()));

    await world.conversations.close(world.id);
    await rest(subscription.frames());

    expect(world.presence.snapshot().subscribers).toBe(0);
    expect(world.heard.at(-1)).toEqual({
      subscribers: 0,
      surfaces: [],
      components: [],
      sources: [],
    });
  });
});
