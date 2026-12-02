import { describe, expect, it } from 'vitest';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { collect } from '@sheavly/testing/fetch/fake-fetch.fake';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { say, scriptedConversations as setup } from '../../testing/conversations.fake.js';
import { GatedStore } from '../../testing/gated-store.fake.js';
import {
  closedConversation,
  hostsKeepingNothing,
  keptConversation,
  ranOnePrompt,
} from '../../testing/stored-conversation.fake.js';
import { everywhere, titlesOf } from '../../testing/titles.fake.js';

const UNKNOWN = conversationIdSchema.parse('00000000-0000-4000-8000-0000000000ff');
const SECRET = 'a secret title the user chose';
const clock = useFixedClock();

/** What the stored listing says of every conversation, as a test compares it. */
async function listed(conversations: ReturnType<typeof setup>['conversations']) {
  return (await conversations.listStored()).map(({ id, title, titleSource, updatedAt }) => ({
    id,
    title,
    titleSource,
    updatedAt,
  }));
}

describe('Conversations.renameStored', () => {
  it('gives a closed conversation a user title and leaves its updatedAt and the others', async () => {
    const store = new MemoryConversationStore();
    const first = await closedConversation(store);
    const second = await closedConversation(store);
    const { conversations } = setup({ store, replies: [] });
    const before = await listed(conversations);

    clock.advance(60_000);
    await conversations.renameStored({ id: first, title: 'My own name' });

    expect(await listed(conversations)).toEqual(
      before.map((each) =>
        each.id === first ? { ...each, title: 'My own name', titleSource: 'user' } : each,
      ),
    );
    expect((await listed(conversations)).find((each) => each.id === second)?.title).not.toBe(
      'My own name',
    );
  });

  it('is found again by a reopen on every title the conversation shows, and no prompt replaces it', async () => {
    const store = new MemoryConversationStore();
    const id = await closedConversation(store);
    const { conversations } = setup({ store, replies: [say('ok')] });

    await conversations.renameStored({ id, title: 'Chosen while stored' });
    await conversations.reopen(id);

    expect(await titlesOf({ conversations, id })).toEqual(everywhere('Chosen while stored'));

    await collect((await conversations.send({ id, prompt: { text: 'a new prompt' } })).events);

    expect(await titlesOf({ conversations, id })).toEqual(everywhere('Chosen while stored'));
    expect((await conversations.listStored())[0]?.titleSource).toBe('user');
  });

  it('keeps the title through a close and a second reopen', async () => {
    const store = new MemoryConversationStore();
    const id = await closedConversation(store);
    const { conversations } = setup({ store, replies: [] });

    await conversations.renameStored({ id, title: 'Chosen while stored' });
    await conversations.reopen(id);
    await titlesOf({ conversations, id });
    await conversations.close(id);
    await conversations.reopen(id);

    expect(await titlesOf({ conversations, id })).toEqual(everywhere('Chosen while stored'));
  });

  it('refuses a live conversation as conversation_live, saying how to rename it, and changes nothing', async () => {
    const store = new MemoryConversationStore();
    const { id, conversations } = await ranOnePrompt(store);

    await expect(conversations.renameStored({ id, title: SECRET })).rejects.toMatchObject({
      reason: 'conversation_live',
      message: expect.stringContaining(`PUT /conversations/${id}/title`) as string,
    });
    await expect(conversations.renameStored({ id, title: SECRET })).rejects.toMatchObject({
      message: expect.not.stringContaining(SECRET) as string,
    });

    expect((await titlesOf({ conversations, id })).stored).toBe('first');
  });

  it('refuses a conversation being closed, and renames it once it is closed', async () => {
    const store = new MemoryConversationStore();
    const { id, conversations } = await ranOnePrompt(store);
    const closing = conversations.close(id);

    await expect(conversations.renameStored({ id, title: 'a name' })).rejects.toMatchObject({
      reason: 'conversation_live',
    });
    await closing;
    await conversations.renameStored({ id, title: 'a name' });

    expect((await conversations.listStored())[0]).toMatchObject({
      title: 'a name',
      titleSource: 'user',
    });
  });

  it('refuses a conversation being reopened, which comes back with the title it had', async () => {
    const store = new GatedStore();
    const id = await closedConversation(store);
    const { conversations } = setup({ store, replies: [] });
    const held = store.hold('list');
    const reopening = conversations.reopen(id);

    await held.reached;
    await expect(conversations.renameStored({ id, title: 'a name' })).rejects.toMatchObject({
      reason: 'conversation_live',
    });
    held.release();
    await reopening;

    expect((await titlesOf({ conversations, id })).stored).toBe('first');
  });

  it('answers not_found for an id nothing keeps, and for a host that keeps nothing', async () => {
    for (const host of hostsKeepingNothing()) {
      await expect(host.renameStored({ id: UNKNOWN, title: 'a name' })).rejects.toMatchObject({
        reason: 'not_found',
      });
    }
  });

  it('answers storage_failed when the store cannot write, and renames once it can', async () => {
    const { store, id, conversations } = await keptConversation(new MemoryConversationStore());

    store.failWith(new Error('EIO'));

    await expect(conversations.renameStored({ id, title: 'a name' })).rejects.toMatchObject({
      reason: 'storage_failed',
      message: expect.not.stringContaining('EIO') as string,
    });

    store.failWith(undefined);
    await conversations.renameStored({ id, title: 'a name' });
    expect((await conversations.listStored())[0]?.title).toBe('a name');
  });

  it.each([
    ['a newline', `${SECRET}\nsecond line`],
    ['an escape sequence', `${SECRET}\u001b[31mred`],
    ['a blank title', '   '],
    ['an over-long title', `${SECRET}${'x'.repeat(80)}`],
  ])(
    'refuses %s as bad_request, as the live rename does, and never says the title',
    async (_, title) => {
      const { id, conversations } = await keptConversation(new MemoryConversationStore());
      const before = await listed(conversations);

      await expect(conversations.renameStored({ id, title })).rejects.toMatchObject({
        reason: 'bad_request',
        message: expect.not.stringContaining(SECRET) as string,
      });
      expect(await listed(conversations)).toEqual(before);
    },
  );
});
