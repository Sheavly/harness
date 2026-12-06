import { describe, expect, it } from 'vitest';
import type { ConversationStore } from '@sheavly/core/store/store.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { LegacyStreamEntry } from '@sheavly/core/store/legacy-stream.types';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import { collect } from '@sheavly/testing/fetch/fake-fetch.fake';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { announcedFailures } from '../../testing/announced-failures.fake.js';
import { say, scriptedConversations } from '../../testing/conversations.fake.js';
import { preChannelCopyOf } from '../../testing/pre-channel-store.fake.js';
import { idlessCopyOf, ReadCountingStore } from '../../testing/restore-stores.fake.js';
import { nativeConversation } from '../../testing/restore-world.fake.js';
import type { StoredChannelsProblem } from '../conversations.types.js';

/** A new host on `store` and what a reopen of it tells the app. */
function hostOn(store: ConversationStore) {
  const problems: StoredChannelsProblem[] = [];
  const { conversations } = scriptedConversations({
    store,
    replies: [say('again')],
    onStoredChannelsProblem: (problem) => problems.push(problem),
  });

  return { conversations, problems };
}

/** An entry of an old stream that starts the main session, with the `seq` it is given. */
function streamEntryAt(seq: number): LegacyStreamEntry {
  const main = sessionIdSchema.parse('main');

  return {
    seq,
    at: 1,
    sessionId: main,
    kind: 'update',
    update: {
      type: 'session_started',
      session: { id: main, rootId: main, depth: 1, title: 'Chat', state: 'idle', startedAt: 1 },
    },
  };
}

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

describe('a reopen restored from the stream because the channels could not be built', () => {
  useFixedClock();

  /** A conversation with no channels whose migration is refused, and the host that reopens it. */
  async function fallbackReopened() {
    const source = await nativeConversation();

    await source.conversations.close(source.id);

    const store = await preChannelCopyOf({ source: source.store, id: source.id });

    store.refuse = new Error('refused');

    const first = hostOn(store);

    await first.conversations.reopen(source.id);

    return { id: source.id, store, first };
  }

  const tokensOf = (host: ReturnType<typeof hostOn>, id: ConversationId) => {
    const { sessions } = host.conversations.get(id).harness;

    return sessions.list().map((session) => [session.title, sessions.lastTokens(session.id)]);
  };

  it('has the tokens of its sub-agents the first time, from the stream, and none the next time: their new channels are empty', async () => {
    const { id, store, first } = await fallbackReopened();
    const fromStream = tokensOf(first, id);

    await first.conversations.close(id);

    const second = hostOn(store);

    await second.conversations.reopen(id);

    const fromChannels = tokensOf(second, id);

    expect(fromStream.filter(([, tokens]) => tokens !== undefined)).toHaveLength(3);
    // Pinned: the restored sessions have nodes with channels that hold nothing of what they used.
    expect(fromChannels.filter(([, tokens]) => tokens !== undefined)).toHaveLength(0);
  });
});
