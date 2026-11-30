import { describe, expect, it } from 'vitest';
import { collect } from '@sheavly/testing/fetch/fake-fetch.fake';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { indexOf } from '@sheavly/testing/store/store-contract.fake';
import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { say, scriptedConversations } from '../../testing/conversations.fake.js';
import { FAST_ID } from '../../testing/run.fake.js';
import { seedMainSession } from '../../testing/stored-conversation.fake.js';
import { everywhere, titlesOf } from '../../testing/titles.fake.js';
import { DEFAULT_CONVERSATION_TITLE } from '../conversations.constants.js';

const id = conversationIdSchema.parse('00000000-0000-4000-8000-0000000000ee');
const SECRET = 'a secret the user typed into the first prompt';
const at = 1;

/** A host on `store` whose conversations the app gives the default title. */
function host(store: MemoryConversationStore) {
  return scriptedConversations({
    store,
    title: DEFAULT_CONVERSATION_TITLE,
    replies: [say('ok'), say('ok')],
  });
}

/** An older conversation: stored with the default title and `history`, closed, never reopened. */
async function olderConversation(history: HistoryMessage[]) {
  const store = new MemoryConversationStore();

  await store.history({ id }).append(history.map((entry, seq) => ({ seq, entry })));
  await store.writeIndex({
    ...indexOf(id, 1, DEFAULT_CONVERSATION_TITLE),
    modelId: FAST_ID,
    status: 'closed',
  });
  await seedMainSession({ store, id, state: 'idle', title: DEFAULT_CONVERSATION_TITLE });

  return store;
}

/** One history entry, said by the user or by the assistant (no tool calls). */
function said(params: { by: 'user' | 'assistant'; content: string }): HistoryMessage {
  const { by, content } = params;

  return by === 'user' ? { role: by, content, at } : { role: by, content, toolCalls: [], at };
}

const user = (content: string) => said({ by: 'user', content });
const assistant = (content: string) => said({ by: 'assistant', content });

async function titleOf(params: { store: MemoryConversationStore; id: ConversationId }) {
  return (await params.store.list()).find((stored) => stored.id === params.id)?.title;
}

describe('reopening a conversation whose title came from its first prompt', () => {
  it('leaves the title unchanged, and a prompt after the reopen does not change it', async () => {
    const store = new MemoryConversationStore();
    const first = host(store);
    const started = await first.conversations.start();

    await collect(
      (await first.conversations.send({ id: started, prompt: { text: 'Original title' } })).events,
    );
    await first.conversations.close(started);

    const second = host(store);

    await second.conversations.reopen(started);

    expect(await titlesOf({ conversations: second.conversations, id: started })).toEqual(
      everywhere('Original title'),
    );

    await collect(
      (await second.conversations.send({ id: started, prompt: { text: 'A different prompt' } }))
        .events,
    );

    expect(await titlesOf({ conversations: second.conversations, id: started })).toEqual(
      everywhere('Original title'),
    );
  });
});

describe('reopening an older conversation stored with the default title', () => {
  it('is titled from its first user message, on the session and in the index', async () => {
    const store = await olderConversation([
      assistant('assistant first'),
      user(`${SECRET}\nsecond line`),
      user('later'),
    ]);
    const { conversations } = host(store);

    expect(await titleOf({ store, id })).toBe('Conversation');

    await conversations.reopen(id);

    expect(await titlesOf({ conversations, id })).toEqual(everywhere(SECRET));
    expect(await titleOf({ store, id })).toBe(SECRET);
  });

  it('is titled once: a prompt after the reopen does not change it', async () => {
    const store = await olderConversation([user('older first message')]);
    const { conversations } = host(store);

    await conversations.reopen(id);
    await collect((await conversations.send({ id, prompt: { text: 'newer prompt' } })).events);

    expect(await titlesOf({ conversations, id })).toEqual(everywhere('older first message'));
  });

  it('stays "Conversation" when its history holds no user message', async () => {
    const store = await olderConversation([assistant('only the assistant spoke')]);
    const { conversations } = host(store);

    await conversations.reopen(id);

    expect(await titlesOf({ conversations, id })).toEqual(everywhere('Conversation'));
  });

  it('is titled by its first prompt when its history holds no user message', async () => {
    const store = await olderConversation([assistant('only the assistant spoke')]);
    const { conversations } = host(store);

    await conversations.reopen(id);
    await collect((await conversations.send({ id, prompt: { text: 'the first prompt' } })).events);
    await collect((await conversations.send({ id, prompt: { text: 'the second' } })).events);

    expect(await titlesOf({ conversations, id })).toEqual(everywhere('the first prompt'));
    expect(await titleOf({ store, id })).toBe('the first prompt');
  });

  it('is titled by its first prompt when it was closed before any prompt', async () => {
    const store = new MemoryConversationStore();
    const first = host(store);
    const started = await first.conversations.start();

    await first.conversations.close(started);

    const second = host(store);

    await second.conversations.reopen(started);
    await collect(
      (await second.conversations.send({ id: started, prompt: { text: 'typed after reopen' } }))
        .events,
    );

    expect(await titlesOf({ conversations: second.conversations, id: started })).toEqual(
      everywhere('typed after reopen'),
    );
  });

  it('stays "Conversation" while it is not reopened: nothing fills the others', async () => {
    const store = await olderConversation([user('never reopened')]);
    const { conversations } = host(store);

    expect(await conversations.listStored()).toMatchObject([{ id, title: 'Conversation' }]);
  });

  it('keeps a title it already has, even when the first message says something else', async () => {
    const store = await olderConversation([user('first message')]);

    await store.writeIndex({ ...indexOf(id, 1, 'Renamed'), modelId: FAST_ID, status: 'closed' });

    const { conversations } = host(store);

    await conversations.reopen(id);

    expect((await conversations.listStored()).map((stored) => stored.title)).toEqual(['Renamed']);
  });
});
