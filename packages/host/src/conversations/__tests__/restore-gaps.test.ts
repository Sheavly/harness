import { describe, expect, it } from 'vitest';
import type { ConversationStore } from '@sheavly/core/store/store.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { treeChannelEntrySchema } from '@sheavly/protocol/tree/tree.validator';
import { readChannel } from '@sheavly/runtime/testing/stored-channels.fake';
import { collect } from '@sheavly/testing/fetch/fake-fetch.fake';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { announcedFailures } from '../../testing/announced-failures.fake.js';
import { hostTellingProblems } from '../../testing/conversations.fake.js';
import { streamEntryAt } from '../../testing/legacy-stream-recording.fake.js';
import { idlessCopyOf, ReadCountingStore } from '../../testing/restore-stores.fake.js';
import { nativeConversation } from '../../testing/restore-world.fake.js';
import type { StoredChannelsProblem } from '../conversations.types.js';

/** A new host on `store` and what a reopen of it tells the app. */
const hostOn = hostTellingProblems;

const gapsOf = (problems: readonly StoredChannelsProblem[]) =>
  problems.filter(({ kind }) => kind === 'restore_gaps');

describe('what a reopen from the channels could not put back', () => {
  useFixedClock();

  it('is counted once per reopen for a conversation stored before the session id: every sub-agent it had', async () => {
    const { id, store: kept, conversations } = await nativeConversation({ crashed: true });

    await conversations.close(id);

    const idless = await idlessCopyOf({ source: kept, id });
    const reopens = [hostOn(idless), hostOn(idless)];

    for (const { conversations: host } of reopens) {
      await host.reopen(id);
      await host.close(id);
    }

    // Their nodes are still on the tree with no id, so the next reopen finds them again.
    for (const { problems } of reopens) {
      expect(gapsOf(problems)).toEqual([
        { id, kind: 'restore_gaps', lostSessions: 6, factsUnknown: 0 },
      ]);
    }
  });

  it('is nothing to tell for a conversation whose sessions all have their id', async () => {
    const { store, id, conversations } = await nativeConversation({ crashed: true });

    await conversations.close(id);

    const host = hostOn(store);

    await host.conversations.reopen(id);
    expect(gapsOf(host.problems)).toEqual([]);
  });

  it('counts the sessions whose agent channel the store could not read, and keeps what it found of the others', async () => {
    const store = new ReadCountingStore();
    const { id, conversations, harness } = await nativeConversation({ store });
    const { sessions } = harness;
    const settled = sessions.list().find(({ title }) => title === 'settled');
    const node = settled && sessions.nodeIdOf(settled.id);

    await conversations.close(id);

    if (!settled || !node) throw new Error('the world has a settled sub-agent');

    store.unreadable.add(node);

    const host = hostOn(store);

    await host.conversations.reopen(id);

    const restored = host.conversations.get(id).harness.sessions;

    expect(gapsOf(host.problems)).toEqual([
      { id, kind: 'restore_gaps', lostSessions: 0, factsUnknown: 1 },
    ]);
    expect(restored.lastTokens(settled.id)).toBeUndefined();
    expect(restored.list().filter(({ id: each }) => restored.lastTokens(each))).toHaveLength(2);
  });
});

describe('a reopen of a conversation that has channels and an old stream with a gap', () => {
  useFixedClock();

  /** The conversation, closed, then an old stream with a gap seeded, and a host that reopens it. */
  async function reopenedGapped() {
    const store = new MemoryConversationStore();
    const { id, conversations } = await nativeConversation({ store });

    await conversations.close(id);
    store.seedStream({ id, entries: [streamEntryAt(0), streamEntryAt(5)] });

    const host = hostOn(store);

    await host.conversations.reopen(id);

    return { id, ...host };
  }

  it('opens from the channels, never reads the stream, and takes the next prompt with nothing announced', async () => {
    const { id, conversations } = await reopenedGapped();
    const { sessions } = conversations.get(id).harness;

    await collect((await conversations.send({ id, prompt: { text: 'carry on' } })).events);

    expect(await announcedFailures({ conversations, id })).toEqual([]);
    expect(sessions.list().map(({ title }) => title)).toEqual(['first', 'settled', 'failed']);
    expect(sessions.releasedStarts()).toHaveLength(2);
  });

  it('closes all the same', async () => {
    const { id, conversations } = await reopenedGapped();

    await expect(conversations.close(id)).resolves.toBeUndefined();
  });
});

/** Reopens conversation `id` and closes it again. */
async function reopenedOnce(params: { store: ConversationStore; id: ConversationId }) {
  const host = hostOn(params.store);

  await host.conversations.reopen(params.id);
  await host.conversations.close(params.id);
}

describe('the tree of a reopened conversation', () => {
  useFixedClock();

  it('is not added to when the conversation already has a tree', async () => {
    const { id, store: kept, conversations } = await nativeConversation();

    await conversations.close(id);

    const before = await readChannel({ store: kept, id, channel: 'tree' });

    await reopenedOnce({ store: kept, id });

    const after = await readChannel({ store: kept, id, channel: 'tree' });

    const added = after.slice(before.length).map((entry) => treeChannelEntrySchema.parse(entry));

    expect(after.slice(0, before.length)).toEqual(before);
    // The main agent goes on under the node it had, idle as it was left: nothing is opened or
    // closed, and no closed node of a restored sub-agent is written.
    expect(added.map(({ type }) => type)).toEqual([]);
  });
});
