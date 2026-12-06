import { describe, expect, it, vi } from 'vitest';
import { StoreError } from '@sheavly/core/errors/store.errors';
import { collect } from '@sheavly/testing/fetch/fake-fetch.fake';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { announcedFailures } from '../../testing/announced-failures.fake.js';
import { say, scriptedConversations } from '../../testing/conversations.fake.js';
import { settledOf } from '../../testing/stored-conversation.fake.js';
import type { StoredChannelsProblem } from '../conversations.types.js';
import { announceStorageFailure } from '../storage.helper.js';

/**
 * A memory store whose channels all refuse a write once `fill` is called, as one full disk does:
 * every file fails with the same code and a message that names its own path.
 */
class FullDisk extends MemoryConversationStore {
  full = false;

  override channel(params: Parameters<MemoryConversationStore['channel']>[0]) {
    const log = super.channel(params);

    const refusal = Object.assign(
      new Error(`ENOSPC: no space left on device, write '${params.channel}'`),
      { code: 'ENOSPC' },
    );

    return {
      head: log.head.bind(log),
      read: log.read.bind(log),
      append: async (entry: Parameters<typeof log.append>[0]) => {
        if (this.full) throw refusal;

        await log.append(entry);
      },
    };
  }
}

/** A kept conversation that ran a prompt, whose channels then fail on the next one. */
async function ranUntilDiskFull(onProblem?: (problem: StoredChannelsProblem) => void) {
  const store = new FullDisk();
  const { conversations } = scriptedConversations({
    store,
    replies: [say('one'), say('two'), say('three')],
    ...(onProblem && { onStoredChannelsProblem: onProblem }),
  });
  const id = await conversations.start();

  await collect((await conversations.send({ id, prompt: { text: 'first' } })).events);
  await settledOf({ conversations, id });

  return { store, conversations, id };
}

describe('a channel that cannot be written', () => {
  it('is announced once for one disk that breaks the tree, a node channel and usage together', async () => {
    const { store, conversations, id } = await ranUntilDiskFull();
    const { harness } = conversations.get(id);

    store.full = true;
    await collect((await conversations.send({ id, prompt: { text: 'second' } })).events);
    await settledOf({ conversations, id });

    // Each writer failed with a message of its own, and the disk's code is what they share.
    const failures = [
      harness.nodeChannels?.failure,
      ...(harness.conversationChannels?.failures ?? []),
    ];

    expect(failures.length).toBeGreaterThan(1);
    expect(new Set(failures.map((failure) => failure?.message)).size).toBe(failures.length);
    expect(await announcedFailures({ conversations, id })).toHaveLength(1);
  });

  it('refuses nothing: the next prompt runs, and only a reopen starts new writers', async () => {
    const { store, conversations, id } = await ranUntilDiskFull();

    store.full = true;
    await collect((await conversations.send({ id, prompt: { text: 'second' } })).events);
    await settledOf({ conversations, id });

    const third = await conversations.send({ id, prompt: { text: 'third' } });

    await collect(third.events);
    await settledOf({ conversations, id });

    expect(conversations.messages(id).at(-1)).toMatchObject({ role: 'assistant' });
    expect(await announcedFailures({ conversations, id })).toHaveLength(1);
  });
});

describe('announcing a storage failure', () => {
  it('does not crash when the session cannot publish it, and reports that once, counts only', async () => {
    const problems: StoredChannelsProblem[] = [];
    const { store, conversations, id } = await ranUntilDiskFull((problem) =>
      problems.push(problem),
    );
    const { sessions } = conversations.get(id).harness;
    const publish = sessions.publish.bind(sessions);

    // Only the announcement fails: the run publishes its own events as it always does.
    vi.spyOn(sessions, 'publish').mockImplementation((record) => {
      if (record.event.type === 'storage_failed') throw new Error('no such session');

      publish(record);
    });
    store.full = true;
    await collect((await conversations.send({ id, prompt: { text: 'second' } })).events);
    await settledOf({ conversations, id });

    expect(problems).toEqual([{ id, kind: 'announce_failed' }]);
  });

  it('still tells the tree channel, and the caller, when the publish throws', async () => {
    const { conversations, id } = await ranUntilDiskFull();
    const live = conversations.get(id);
    const { treeChannel } = live.harness;

    if (!treeChannel) throw new Error('the conversation keeps a tree channel');

    const told = vi.spyOn(treeChannel, 'noteStorageFailed');
    const unpublished = vi.fn();

    vi.spyOn(live.harness.sessions, 'publish').mockImplementation(() => {
      throw new Error('no such session');
    });
    announceStorageFailure({
      live,
      failure: new StoreError({ reason: 'failed', message: 'disk gone' }),
      onUnpublished: unpublished,
    });

    expect(unpublished).toHaveBeenCalledTimes(1);
    expect(told).toHaveBeenCalledWith('disk gone');
  });
});
