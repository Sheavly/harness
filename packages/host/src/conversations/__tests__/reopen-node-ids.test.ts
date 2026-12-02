import { describe, expect, it } from 'vitest';
import { isConversationChannel } from '@sheavly/protocol/channel/channel.utils';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { ConversationsError } from '../../errors/conversations.errors.js';
import { say, scriptedConversations } from '../../testing/conversations.fake.js';
import { ranOnePrompt } from '../../testing/stored-conversation.fake.js';
import type { Conversations } from '../conversations.service.js';

const nodeChannelsOf = async (params: { store: MemoryConversationStore; id: ConversationId }) =>
  (await params.store.channels(params.id)).filter((channel) => !isConversationChannel(channel));

/** A new host on the store of a conversation a process left open, with the conversation reopened. */
async function reopened(store: MemoryConversationStore, id: ConversationId) {
  const { conversations } = scriptedConversations({ store, replies: [say('two')] });

  await conversations.reopen(id);
  await conversations.get(id).harness.nodeChannels?.flush();

  return conversations;
}

const mainNodeOf = (conversations: Conversations, id: ConversationId) => {
  const { sessions, mainSession } = conversations.get(id).harness;

  return sessions.nodeIdOf(mainSession.id);
};

/** The reason a command to `node` is refused for, or undefined when it is not. */
async function refusalOf(params: {
  conversations: Conversations;
  id: ConversationId;
  node: string;
}): Promise<string | undefined> {
  try {
    await params.conversations.cancelNode({ id: params.id, node: params.node });
  } catch (caughtError) {
    if (caughtError instanceof ConversationsError) return caughtError.reason;

    throw caughtError;
  }

  return undefined;
}

describe('the node ids of a reopened conversation', () => {
  it('start past the ones its earlier life stored, so none is the name of a stored channel', async () => {
    const store = new MemoryConversationStore();
    const { id } = await ranOnePrompt(store);
    const earlier = await nodeChannelsOf({ store, id });
    const conversations = await reopened(store, id);

    expect(earlier).toEqual(['a1']);
    expect(mainNodeOf(conversations, id)).toBe('a2');
    expect(await nodeChannelsOf({ store, id })).toEqual(['a1', 'a2']);
  });

  it('go on past the highest number however many reopens there were', async () => {
    const store = new MemoryConversationStore();
    const { id } = await ranOnePrompt(store);

    await reopened(store, id);

    const third = await reopened(store, id);

    expect(mainNodeOf(third, id)).toBe('a3');
    expect(await nodeChannelsOf({ store, id })).toEqual(['a1', 'a2', 'a3']);
  });

  it('read a node of the earlier life as ended, and one never issued as not there', async () => {
    const store = new MemoryConversationStore();
    const { id } = await ranOnePrompt(store);
    const conversations = await reopened(store, id);

    // `a1` was the earlier life's main agent: it is history now, as a released node is.
    expect(await refusalOf({ conversations, id, node: 'a1' })).toBe('node_ended');
    expect(await refusalOf({ conversations, id, node: 'a9' })).toBe('not_found');
  });
});
