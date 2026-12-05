import { describe, expect, it } from 'vitest';
import { StoreError } from '@sheavly/core/errors/store.errors';
import type { HistoryLog } from '@sheavly/core/store/store.types';
import { readChannel } from '@sheavly/runtime/testing/stored-channels.fake';
import { STARTED_BY } from '@sheavly/runtime/testing/sessions.fake';
import { answerWaitingApproval, askMainApproval } from '@sheavly/runtime/testing/tree-actions.fake';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { collect } from '@sheavly/testing/fetch/fake-fetch.fake';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { announcedFailures } from '../../testing/announced-failures.fake.js';
import { say, scriptedConversations } from '../../testing/conversations.fake.js';
import { mainChannelOf, outlineOf } from '../../testing/main-channel.fake.js';
import { preChannelConversation } from '../../testing/pre-channel-store.fake.js';
import { nativeConversation } from '../../testing/restore-world.fake.js';
import { settledOf } from '../../testing/stored-conversation.fake.js';
import { storedTreeOf } from '../../testing/stored-tree.fake.js';

/** A store whose history writes fail while `failing` is set, and whose channels work. */
class FailingHistory extends MemoryConversationStore {
  failing = false;

  override history(params: Parameters<MemoryConversationStore['history']>[0]): HistoryLog {
    const log = super.history(params);

    return {
      read: (from) => log.read(from),
      append: async (records) => {
        if (this.failing) throw new StoreError({ reason: 'failed', message: 'history disk gone' });

        await log.append(records);
      },
    };
  }
}

/** A store whose old stream cannot be read at all, however it is asked. */
class UnreadableStream extends MemoryConversationStore {
  override legacyStream(): ReturnType<MemoryConversationStore['legacyStream']> {
    throw new StoreError({ reason: 'failed', message: 'the old stream is unreadable' });
  }

  override streamForMigration(): ReturnType<MemoryConversationStore['streamForMigration']> {
    throw new StoreError({ reason: 'failed', message: 'the old stream is unreadable' });
  }
}

describe('a new conversation’s run leaves no stream', () => {
  useFixedClock();

  it('has none of its prompts, sub-agent and approval in a stream: the channels hold them', async () => {
    const store = new MemoryConversationStore();
    const { conversations } = scriptedConversations({
      store,
      replies: [say('one'), say('two')],
    });
    const id = await conversations.start();

    await collect((await conversations.send({ id, prompt: { text: 'first' } })).events);

    const { harness } = conversations.get(id);
    const waiting = askMainApproval(harness);

    // Between prompts the main session is idle, and only a running one starts sub-agents.
    harness.sessions.resume(harness.mainSession.id);

    const child = harness.sessions.startChild({
      parentId: harness.mainSession.id,
      startedByCall: STARTED_BY,
      title: 'Child',
    });

    harness.sessions.end({ id: child.id, state: 'completed' });
    answerWaitingApproval(harness);
    await waiting;
    harness.sessions.idle({ id: harness.mainSession.id, outcome: 'completed' });
    await collect((await conversations.send({ id, prompt: { text: 'second' } })).events);
    await settledOf({ conversations, id });

    const tree = (await storedTreeOf({ store, id, harness })).map(({ type }) => type);

    expect(await collect(store.legacyStream(id).read())).toEqual([]);
    expect(tree).toEqual(expect.arrayContaining(['node_opened', 'approval_requested']));
    expect(outlineOf(await mainChannelOf({ store, id, harness }))).toContain('event:done');
  });
});

describe('a conversation whose storage fails', () => {
  useFixedClock();

  /** A kept conversation that ran a prompt, whose history writes then fail on the next one. */
  async function failedHistory() {
    const store = new FailingHistory();
    const { conversations } = scriptedConversations({
      store,
      replies: [say('one'), say('two'), say('three')],
    });
    const id = await conversations.start();

    await collect((await conversations.send({ id, prompt: { text: 'fine' } })).events);
    await settledOf({ conversations, id });
    store.failing = true;
    await collect((await conversations.send({ id, prompt: { text: 'lost' } })).events);
    await settledOf({ conversations, id });

    return { store, conversations, id };
  }

  it('announces it once on the feed, the tree stores it, and the next prompt is refused', async () => {
    const { store, conversations, id } = await failedHistory();
    const { harness } = conversations.get(id);
    const heard = await announcedFailures({ conversations, id });
    const tree = await storedTreeOf({ store, id, harness });

    expect(heard).toEqual([expect.stringContaining('history disk gone')]);
    // The failure is the conversation's, so the tree holds it and an agent's channel does not.
    expect(outlineOf(await mainChannelOf({ store, id, harness }))).not.toContain(
      'event:storage_failed',
    );
    expect(tree.filter(({ type }) => type === 'storage_failed')).toMatchObject([
      { error: expect.stringContaining('history disk gone') as string },
    ]);
    // Usage keeps tokens only: a failure is not one of its entries.
    expect(
      (await readChannel({ store, id, channel: 'usage' })).map((entry) => entry.type),
    ).not.toContain('storage_failed');
    await expect(conversations.send({ id, prompt: { text: 'refused' } })).rejects.toMatchObject({
      reason: 'storage_failed',
    });
  });

  it('takes the next prompt once the keeper’s disk has recovered: only the keeper is retried', async () => {
    const { store, conversations, id } = await failedHistory();

    store.failing = false;

    await expect(conversations.send({ id, prompt: { text: 'again' } })).resolves.toBeDefined();
    expect(conversations.get(id).harness.nodeChannels?.failure).toBeUndefined();
  });
});

describe('a conversation reopened from the old layout', () => {
  useFixedClock();

  it('without channels, builds them from the old stream and then takes a prompt with nothing announced', async () => {
    const { store, id, conversations } = await preChannelConversation({ prompts: 2 });

    await conversations.reopen(id);
    await collect((await conversations.send({ id, prompt: { text: 'carry on' } })).events);
    await settledOf({ conversations, id });

    expect(store.creates).toBe(1);
    expect(await store.channels(id)).toContain('tree');
    expect(await announcedFailures({ conversations, id })).toEqual([]);
    expect(conversations.messages(id).at(-1)).toMatchObject({ role: 'assistant' });
  });

  it('with channels, restores from them and takes a prompt, whatever its old stream holds', async () => {
    const store = new UnreadableStream();
    const first = await nativeConversation({ store });

    await first.conversations.close(first.id);

    const { conversations } = scriptedConversations({ store, replies: [say('again')] });

    await conversations.reopen(first.id);
    await collect(
      (await conversations.send({ id: first.id, prompt: { text: 'carry on' } })).events,
    );
    await settledOf({ conversations, id: first.id });

    expect(await announcedFailures({ conversations, id: first.id })).toEqual([]);
    expect(conversations.messages(first.id).at(-1)).toMatchObject({ role: 'assistant' });
  });
});
