import { describe, expect, it } from 'vitest';
import { isConversationChannel } from '@sheavly/protocol/channel/channel.utils';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { startRunningService } from '@sheavly/runtime/testing/tree-actions.fake';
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
  it('keep the main agent’s node, and start new ones past the ones its earlier life stored', async () => {
    const store = new MemoryConversationStore();
    const { id } = await ranOnePrompt(store);
    const earlier = await nodeChannelsOf({ store, id });
    const conversations = await reopened(store, id);
    const { harness } = conversations.get(id);

    // The main agent goes on under the node it had, with the channel it had.
    expect(earlier).toEqual(['a1']);
    expect(mainNodeOf(conversations, id)).toBe('a1');
    expect(await nodeChannelsOf({ store, id })).toEqual(['a1']);

    // A node of this life is numbered past the stored ones, so none is the name of a stored channel.
    harness.sessions.resume(harness.mainSession.id);
    startRunningService(harness);
    await harness.nodeChannels?.flush();
    expect(await nodeChannelsOf({ store, id })).toEqual(['a1', 's2']);
  });

  it('go on with the same main node however many reopens there were', async () => {
    const store = new MemoryConversationStore();
    const { id } = await ranOnePrompt(store);

    await reopened(store, id);

    const third = await reopened(store, id);

    expect(mainNodeOf(third, id)).toBe('a1');
    expect(await nodeChannelsOf({ store, id })).toEqual(['a1']);
  });

  it('read the main agent’s node as live, and one never issued as not there', async () => {
    const store = new MemoryConversationStore();
    const { id } = await ranOnePrompt(store);
    const conversations = await reopened(store, id);

    // `a1` is the live main agent: a command to it is taken (a cancel is the conversation's stop),
    // not refused as for a node that ended.
    expect(await refusalOf({ conversations, id, node: 'a1' })).toBeUndefined();
    expect(await refusalOf({ conversations, id, node: 'a9' })).toBe('not_found');
  });
});
