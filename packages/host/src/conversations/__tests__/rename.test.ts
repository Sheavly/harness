import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { indexOf } from '@sheavly/testing/store/store-contract.fake';
import { collect } from '@sheavly/testing/fetch/fake-fetch.fake';
import { describe, expect, it } from 'vitest';
import { ConversationsError } from '../../errors/conversations.errors.js';
import { say, scriptedConversations } from '../../testing/conversations.fake.js';
import { FAST_ID } from '../../testing/run.fake.js';
import { seedMainSession } from '../../testing/stored-conversation.fake.js';
import { everywhere, titlesOf } from '../../testing/titles.fake.js';
import { DEFAULT_CONVERSATION_TITLE } from '../conversations.constants.js';
import type { Conversations } from '../conversations.service.js';
import { canRetitle } from '../conversation-title.utils.js';

const seeded = conversationIdSchema.parse('00000000-0000-4000-8000-0000000000ef');
const SECRET = 'a secret title the user chose';

function host(store: MemoryConversationStore) {
  return scriptedConversations({
    store,
    title: DEFAULT_CONVERSATION_TITLE,
    replies: Array.from({ length: 6 }, () => say('ok')),
  });
}

function kept() {
  const store = new MemoryConversationStore();
  const { conversations } = host(store);
  const prompt = async (id: ConversationId, text: string, on: Conversations = conversations) => {
    await collect((await on.send({ id, prompt: { text } })).events);
  };

  return { store, conversations, prompt };
}

/** The stored entry's title and source, once the host's queued writes are done. */
async function storedOf(params: { conversations: Conversations; id: ConversationId }) {
  await titlesOf(params);

  const entry = (await params.conversations.listStored()).find((each) => each.id === params.id);

  return { title: entry?.title, titleSource: entry?.titleSource };
}

/** A stored, closed conversation whose index says `title` and, when given, `titleSource`. */
async function storedWith(params: {
  title: string;
  titleSource?: 'default' | 'prompt' | 'user';
  history?: HistoryMessage[];
}) {
  const { title, titleSource, history = [] } = params;
  const store = new MemoryConversationStore();

  await store.history({ id: seeded }).append(history.map((entry, seq) => ({ seq, entry })));
  await store.writeIndex({
    ...indexOf(seeded, 1, title),
    modelId: FAST_ID,
    status: 'closed',
    ...(titleSource && { titleSource }),
  });
  await seedMainSession({ store, id: seeded, state: 'idle', title });

  return store;
}

const firstMessage: HistoryMessage = { role: 'user', content: 'the first message', at: 1 };

describe('renaming a live conversation', () => {
  it('sets the title on the session, the list, the details and the index, as a user title', async () => {
    const { conversations } = kept();
    const id = await conversations.start();

    conversations.rename({ id, title: 'My own name' });

    expect(await titlesOf({ conversations, id })).toEqual(everywhere('My own name'));
    expect(await storedOf({ conversations, id })).toEqual({
      title: 'My own name',
      titleSource: 'user',
    });
  });

  it('is not undone by the first prompt', async () => {
    const { conversations, prompt } = kept();
    const id = await conversations.start();

    conversations.rename({ id, title: 'Chosen before any prompt' });
    await prompt(id, 'the first prompt');

    expect(await titlesOf({ conversations, id })).toEqual(everywhere('Chosen before any prompt'));
    expect((await storedOf({ conversations, id })).titleSource).toBe('user');
  });

  it('replaces a title a prompt made, and no later prompt changes it back', async () => {
    const { conversations, prompt } = kept();
    const id = await conversations.start();

    await prompt(id, 'made from the prompt');

    expect((await storedOf({ conversations, id })).titleSource).toBe('prompt');

    conversations.rename({ id, title: 'Chosen after' });
    await prompt(id, 'another prompt');

    expect(await titlesOf({ conversations, id })).toEqual(everywhere('Chosen after'));
  });

  it('writes the index for the same title, which becomes a user title', async () => {
    const { conversations, prompt } = kept();
    const id = await conversations.start();

    await prompt(id, 'Same title');
    conversations.rename({ id, title: 'Same title' });

    expect(await storedOf({ conversations, id })).toEqual({
      title: 'Same title',
      titleSource: 'user',
    });
  });

  it('keeps the last of two renames in a row', async () => {
    const { conversations } = kept();
    const id = await conversations.start();

    conversations.rename({ id, title: 'first name' });
    conversations.rename({ id, title: 'second name' });

    expect(await titlesOf({ conversations, id })).toEqual(everywhere('second name'));
  });

  it('accepts leading and trailing spaces as given', async () => {
    const { conversations } = kept();
    const id = await conversations.start();

    conversations.rename({ id, title: '  padded  ' });

    expect(await titlesOf({ conversations, id })).toEqual(everywhere('  padded  '));
  });
});

describe('a rename that is refused', () => {
  it('is a bad_request that leaves the title and the index as they were, and never says the title', async () => {
    const { conversations, prompt } = kept();
    const id = await conversations.start();

    await prompt(id, 'the title it has');

    let reason: string | undefined;
    let message = '';

    try {
      conversations.rename({ id, title: `${SECRET}\nsecond line` });
    } catch (caughtError) {
      if (caughtError instanceof ConversationsError) {
        reason = caughtError.reason;
        message = caughtError.message;
      }
    }

    expect(reason).toBe('bad_request');
    expect(message).not.toBe('');
    expect(message).not.toContain(SECRET);
    expect(await titlesOf({ conversations, id })).toEqual(everywhere('the title it has'));
    expect((await storedOf({ conversations, id })).titleSource).toBe('prompt');
  });

  it('is not_found for a conversation that is not live', async () => {
    const { conversations } = kept();
    const closed = await conversations.start();

    await conversations.close(closed);

    expect(() => {
      conversations.rename({ id: closed, title: 'a name' });
    }).toThrow(expect.objectContaining({ reason: 'not_found' }));
    expect(() => {
      conversations.rename({ id: seeded, title: 'a name' });
    }).toThrow(expect.objectContaining({ reason: 'not_found' }));
  });
});

describe('a title a user chose across a reopen', () => {
  it('is found again, and the first prompt after the reopen does not replace it', async () => {
    const { store, conversations } = kept();
    const id = await conversations.start();

    conversations.rename({ id, title: 'Survives' });
    await titlesOf({ conversations, id });
    await conversations.close(id);

    const second = host(store);

    await second.conversations.reopen(id);
    await collect(
      (await second.conversations.send({ id, prompt: { text: 'a new prompt' } })).events,
    );

    expect(await titlesOf({ conversations: second.conversations, id })).toEqual(
      everywhere('Survives'),
    );
    expect((await storedOf({ conversations: second.conversations, id })).titleSource).toBe('user');
  });

  it('stays a user title when it is exactly "Conversation", and the lazy fill leaves it', async () => {
    const store = await storedWith({
      title: DEFAULT_CONVERSATION_TITLE,
      titleSource: 'user',
      history: [firstMessage],
    });
    const { conversations } = host(store);

    await conversations.reopen(seeded);
    await collect((await conversations.send({ id: seeded, prompt: { text: 'later' } })).events);

    expect(await titlesOf({ conversations, id: seeded })).toEqual(everywhere('Conversation'));
    expect((await storedOf({ conversations, id: seeded })).titleSource).toBe('user');
  });

  it('is kept when a conversation renamed to "Conversation" is closed and reopened', async () => {
    const { store, conversations, prompt } = kept();
    const id = await conversations.start();

    await prompt(id, 'a prompt title');
    conversations.rename({ id, title: DEFAULT_CONVERSATION_TITLE });
    await titlesOf({ conversations, id });
    await conversations.close(id);

    const second = host(store);

    await second.conversations.reopen(id);
    await prompt(id, 'another', second.conversations);

    expect(await storedOf({ conversations: second.conversations, id })).toEqual({
      title: DEFAULT_CONVERSATION_TITLE,
      titleSource: 'user',
    });
  });
});

describe('a stored index without a title source', () => {
  it('reads the default title as `default`: the lazy fill titles it as a prompt title', async () => {
    const store = await storedWith({ title: DEFAULT_CONVERSATION_TITLE, history: [firstMessage] });
    const { conversations } = host(store);

    await conversations.reopen(seeded);

    expect(await storedOf({ conversations, id: seeded })).toEqual({
      title: 'the first message',
      titleSource: 'prompt',
    });
  });

  it('reads any other title as `prompt`, and the lazy fill leaves it', async () => {
    const store = await storedWith({ title: 'Older title', history: [firstMessage] });
    const { conversations } = host(store);

    await conversations.reopen(seeded);

    expect(await storedOf({ conversations, id: seeded })).toEqual({
      title: 'Older title',
      titleSource: 'prompt',
    });
  });

  it('can be renamed after a reopen', async () => {
    const store = await storedWith({ title: 'Older title' });
    const { conversations } = host(store);

    await conversations.reopen(seeded);
    conversations.rename({ id: seeded, title: 'New name' });

    expect(await storedOf({ conversations, id: seeded })).toEqual({
      title: 'New name',
      titleSource: 'user',
    });
  });
});

describe('which titles an automatic one may replace', () => {
  it('replaces `default` and `prompt`, never `user`', () => {
    expect(canRetitle('default')).toBe(true);
    expect(canRetitle('prompt')).toBe(true);
    expect(canRetitle('user')).toBe(false);
  });
});
