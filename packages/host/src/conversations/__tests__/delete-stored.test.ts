import { describe, expect, it } from 'vitest';
import { readHistoryEntries } from '@sheavly/core/store/history-log.helper';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { collect } from '@sheavly/testing/fetch/fake-fetch.fake';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { scriptedConversations as setup } from '../../testing/conversations.fake.js';
import { GatedStore } from '../../testing/gated-store.fake.js';
import { ranOnePrompt } from '../../testing/stored-conversation.fake.js';

const UNKNOWN = conversationIdSchema.parse('00000000-0000-4000-8000-0000000000ff');

/** A conversation that ran one prompt on `store` and was closed. */
async function closedConversation(store: MemoryConversationStore) {
  const { id, conversations } = await ranOnePrompt(store);

  await conversations.close(id);

  return id;
}

describe('Conversations.deleteStored', () => {
  it('removes a closed conversation whole: index, history, stream and channels', async () => {
    const store = new MemoryConversationStore();
    const id = await closedConversation(store);
    const { conversations } = setup({ store, replies: [] });

    expect(await store.channels(id)).not.toEqual([]);

    await conversations.deleteStored(id);

    expect(await conversations.listStored()).toEqual([]);
    expect(await readHistoryEntries(store.history({ id }))).toEqual([]);
    expect(await store.channels(id)).toEqual([]);
    expect(await collect(store.entries(id).read())).toEqual([]);
    await expect(conversations.reopen(id)).rejects.toMatchObject({ reason: 'not_found' });
  });

  it('removes only the conversation it was given', async () => {
    const store = new MemoryConversationStore();
    const first = await closedConversation(store);
    const second = await closedConversation(store);
    const { conversations } = setup({ store, replies: [] });

    await conversations.deleteStored(first);

    expect((await conversations.listStored()).map((stored) => stored.id)).toEqual([second]);
  });

  it('refuses a live conversation, and removes nothing', async () => {
    const store = new MemoryConversationStore();
    const { id, conversations } = await ranOnePrompt(store);

    await expect(conversations.deleteStored(id)).rejects.toMatchObject({
      reason: 'conversation_live',
      message: expect.stringContaining('close it first') as string,
    });

    expect(conversations.list().map((live) => live.id)).toEqual([id]);
    expect((await conversations.listStored()).map((stored) => stored.id)).toEqual([id]);
    expect((await readHistoryEntries(store.history({ id }))).length).toBeGreaterThan(0);
  });

  it('can delete it once it is closed, and a second delete is not_found', async () => {
    const store = new MemoryConversationStore();
    const { id, conversations } = await ranOnePrompt(store);

    await conversations.close(id);
    await conversations.deleteStored(id);

    await expect(conversations.deleteStored(id)).rejects.toMatchObject({ reason: 'not_found' });
  });

  it('waits for a conversation that is closing, then deletes it', async () => {
    const store = new MemoryConversationStore();
    const { id, conversations } = await ranOnePrompt(store);
    const closing = conversations.close(id);
    const deleting = conversations.deleteStored(id);

    await Promise.all([closing, deleting]);

    expect(await store.list()).toEqual([]);
  });

  it('answers storage_failed when the store cannot delete, and can delete once it can', async () => {
    const store = new MemoryConversationStore();
    const id = await closedConversation(store);
    const { conversations } = setup({ store, replies: [] });

    store.failWith(new Error('EIO'));

    await expect(conversations.deleteStored(id)).rejects.toMatchObject({
      reason: 'storage_failed',
      message: expect.not.stringContaining('EIO') as string,
    });

    store.failWith(undefined);
    expect((await conversations.listStored()).map((stored) => stored.id)).toEqual([id]);
    await conversations.deleteStored(id);
    expect(await conversations.listStored()).toEqual([]);
  });

  it('answers not_found for an id nothing keeps, and for a host that keeps nothing', async () => {
    const { conversations } = setup({ store: new MemoryConversationStore(), replies: [] });
    const keepsNothing = setup({ replies: [] }).conversations;

    await expect(conversations.deleteStored(UNKNOWN)).rejects.toMatchObject({
      reason: 'not_found',
    });
    await expect(keepsNothing.deleteStored(UNKNOWN)).rejects.toMatchObject({
      reason: 'not_found',
    });
  });
});

describe('Conversations.deleteStored and a reopen of the same id', () => {
  async function reopenable() {
    const store = new GatedStore();
    const id = await closedConversation(store);

    return { store, id, conversations: setup({ store, replies: [] }).conversations };
  }

  it('refuses a delete while the reopen is reading, and the conversation comes back whole', async () => {
    const { store, id, conversations } = await reopenable();
    const held = store.hold('list');
    const reopening = conversations.reopen(id);

    await held.reached;

    await expect(conversations.deleteStored(id)).rejects.toMatchObject({
      reason: 'conversation_live',
    });
    held.release();
    await reopening;

    expect(conversations.list().map((live) => live.id)).toEqual([id]);
    expect((await readHistoryEntries(store.history({ id }))).length).toBeGreaterThan(0);
  });

  it('refuses a delete that is still checking when a reopen arrives, and the reopen wins', async () => {
    const { store, id, conversations } = await reopenable();
    const held = store.hold('list');
    const deleting = conversations.deleteStored(id);
    const refused = expect(deleting).rejects.toMatchObject({
      reason: 'conversation_live',
      message: expect.stringContaining('being reopened') as string,
    });

    await held.reached;

    const reopening = conversations.reopen(id);

    held.release();
    await refused;
    await reopening;

    expect(conversations.list().map((live) => live.id)).toEqual([id]);
    expect((await store.list()).map((stored) => stored.id)).toEqual([id]);
  });

  it('lets a delete that began first finish, and the reopen then finds nothing', async () => {
    const { store, id, conversations } = await reopenable();
    const held = store.hold('delete');
    const deleting = conversations.deleteStored(id);

    await held.reached;

    const reopening = conversations.reopen(id);

    held.release();
    await deleting;

    await expect(reopening).rejects.toMatchObject({ reason: 'not_found' });
    expect(await store.list()).toEqual([]);
    expect(conversations.list()).toEqual([]);
  });

  it('shares one delete between two at once, so neither ends half done', async () => {
    const { store, id, conversations } = await reopenable();
    const held = store.hold('delete');
    const first = conversations.deleteStored(id);
    const second = conversations.deleteStored(id);

    await held.reached;
    held.release();

    await Promise.all([first, second]);

    expect(await store.list()).toEqual([]);
    expect(conversations.list()).toEqual([]);
  });
});
