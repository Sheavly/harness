import { describe, expect, it } from 'vitest';
import { now } from '@sheavly/core/clock/clock.helper';
import type { ConversationStore } from '@sheavly/core/store/store.types';
import { seedRecordedStream } from '../../testing/legacy-stream-recording.fake.js';
import { MAX_TREE_NODES } from '@sheavly/protocol/node/node.constants';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { TreeChannelWriter } from '@sheavly/runtime/nodes/tree-channel-writer.service';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { say, scriptedConversations } from '../../testing/conversations.fake.js';
import { preChannelCopyOf } from '../../testing/pre-channel-store.fake.js';
import { nativeConversation } from '../../testing/restore-world.fake.js';
import { migratePreChannelConversation } from '../pre-channel-migration.helper.js';
import { observeBothRestores } from '../restore-compare.helper.js';
import { compareRestores } from '../restore-compare.utils.js';

/**
 * Restores `id` both ways at one moment and says how they compare: names and counts only, so a
 * failure never prints what a conversation says.
 */
async function restoredBothWays(params: { store: ConversationStore; id: ConversationId }) {
  // The runtime no longer writes a stream: the recording of what it told stands in for the one
  // an earlier release left, which is what the comparison restores from.
  await seedRecordedStream(params);

  const seen = await observeBothRestores({ ...params, at: now() });
  const comparison = compareRestores({ from: seen.stream, to: seen.channels });

  return { ...seen, comparison };
}

/** A host on `store` that reopens `id` and closes it again, as a person who comes back does. */
async function reopenedAndClosed(params: { store: ConversationStore; id: ConversationId }) {
  const { conversations } = scriptedConversations({ store: params.store, replies: [say('again')] });

  await conversations.reopen(params.id);
  await conversations.close(params.id);
}

describe('a reopen restored from the channels is the reopen restored from the stream', () => {
  useFixedClock();

  it('is, for a conversation the real runtime ran and closed', async () => {
    const { store, id, conversations } = await nativeConversation();

    await conversations.close(id);

    const { comparison } = await restoredBothWays({ store, id });

    expect(comparison.differing).toEqual([]);
    // Not an empty comparison: a released pair, live ones, usage, messages and owed reports.
    expect(comparison.counts).toMatchObject({ released: 2, lastTokens: 3, owed: 3 });
    expect(comparison.counts.sessions).toBeGreaterThanOrEqual(3);
    expect(comparison.counts.messages).toBeGreaterThanOrEqual(1);
  });

  it('is, for one the process left running: a sub-agent open under an open one, a service, a queued line', async () => {
    const { store, id } = await nativeConversation({ crashed: true });
    const { comparison, lostSubAgents } = await restoredBothWays({ store, id });

    expect(comparison.differing).toEqual([]);
    expect(comparison.counts.sessions).toBeGreaterThanOrEqual(5);
    expect(lostSubAgents).toBe(0);
  });

  it('is, once a reopen has closed what was open, and again after the next reopens (the main session has three lives)', async () => {
    const { store, id } = await nativeConversation({ crashed: true });

    await reopenedAndClosed({ store, id });
    expect((await restoredBothWays({ store, id })).comparison.differing).toEqual([]);

    await reopenedAndClosed({ store, id });

    const { comparison, logs } = await restoredBothWays({ store, id });

    expect(comparison.differing).toEqual([]);
    expect(logs.channels.sessions.filter(({ depth }) => depth === 1)).toHaveLength(1);
    expect(comparison.counts.sessions).toBeGreaterThanOrEqual(5);
  });

  it('is, for a pre-channel conversation migrated once: the migration writes the session ids and the releases', async () => {
    const source = await nativeConversation();

    await source.conversations.close(source.id);

    const store = await preChannelCopyOf({ source: source.store, id: source.id });

    await migratePreChannelConversation({ store, id: source.id });

    const { comparison } = await restoredBothWays({ store, id: source.id });

    expect(comparison.differing).toEqual([]);
    // The migrated agent channels keep their usage events, so the tokens come back too.
    expect(comparison.counts).toMatchObject({ released: 2, lastTokens: 3, owed: 3 });
  });

  it('is, for a pre-channel conversation the process died in, after its first reopen migrated and restored it', async () => {
    const source = await nativeConversation({ crashed: true });
    const store = await preChannelCopyOf({ source: source.store, id: source.id });

    await reopenedAndClosed({ store, id: source.id });

    const { comparison } = await restoredBothWays({ store, id: source.id });

    expect(comparison.differing).toEqual([]);
    expect(comparison.counts.sessions).toBeGreaterThanOrEqual(5);
  });

  it('is, for a second reopen of a pre-channel conversation', async () => {
    const source = await nativeConversation();

    await source.conversations.close(source.id);

    const store = await preChannelCopyOf({ source: source.store, id: source.id });

    await reopenedAndClosed({ store, id: source.id });
    await reopenedAndClosed({ store, id: source.id });

    expect((await restoredBothWays({ store, id: source.id })).comparison.differing).toEqual([]);
  });
});

describe('a conversation whose tree dropped nodes (it holds at most MAX_TREE_NODES)', () => {
  useFixedClock();

  it('restores from the channels as from the stream: the released sub-agents and the ended ones a report is owed for are still there', async () => {
    const { store, id, conversations } = await nativeConversation({ commands: 1_100 });

    await conversations.close(id);

    const { comparison, logs } = await restoredBothWays({ store, id });
    const stored = await TreeChannelWriter.readStored({ store, id });
    const nodes = stored && 'tree' in stored ? stored.tree.nodes : [];

    // The tree no longer holds the sub-agents, so only the entries the restore reads them from do.
    expect(nodes).toHaveLength(MAX_TREE_NODES);
    expect(nodes.filter((node) => node.kind === 'agent' && node.parent !== undefined)).toEqual([]);
    expect(comparison.differing).toEqual([]);
    expect(comparison.counts).toMatchObject({ released: 2, lastTokens: 3, owed: 3 });
    expect(logs.channels.sessions.map(({ title }) => title)).toEqual([
      'first',
      'settled',
      'failed',
    ]);
    expect(logs.channels.gaps).toBeUndefined();
  });

  it('answers a publish for a released session as released, not as one that never was', async () => {
    const { store, id, conversations } = await nativeConversation({ commands: 1_100 });

    await conversations.close(id);

    const host = scriptedConversations({ store, replies: [say('again')] }).conversations;

    await host.reopen(id);

    const { sessions } = host.get(id).harness;
    const released = sessions.releasedStarts();

    expect(released).toHaveLength(2);

    for (const { id: sessionId } of released) {
      expect(sessions.isReleased(sessionId)).toBe(true);
      expect(() =>
        sessions.publish({ sessionId, event: { seq: 0, type: 'usage', usage: { tokens: null } } }),
      ).toThrow(expect.objectContaining({ reason: 'session_released' }));
    }
  });
});

describe('what the comparison reports', () => {
  useFixedClock();

  it('names the fields that differ and counts, and holds nothing a conversation says', async () => {
    const { store, id, conversations } = await nativeConversation();

    await conversations.close(id);

    const { stream, channels } = await restoredBothWays({ store, id });
    const comparison = compareRestores({
      from: stream,
      to: {
        ...channels,
        lastTokens: channels.lastTokens.map(([session]): [typeof session, undefined] => [
          session,
          undefined,
        ]),
        messages: [],
      },
    });

    expect(comparison.equal).toBe(false);
    expect(comparison.differing).toEqual(['lastTokens', 'messages']);
    expect(Object.keys(comparison).sort()).toEqual(['counts', 'differing', 'equal']);
    expect(JSON.stringify(comparison)).not.toContain('findings');
  });

  it('reads end times a few milliseconds apart as one only when it is told how far apart they may be', async () => {
    const { store, id, conversations } = await nativeConversation({ crashed: true });
    const { stream, channels } = await restoredBothWays({ store, id });
    const later = {
      ...channels,
      sessions: channels.sessions.map((session) =>
        session.endedAt === undefined ? session : { ...session, endedAt: session.endedAt + 3 },
      ),
    };

    await conversations.close(id);

    expect(compareRestores({ from: stream, to: later }).differing).toEqual(['sessions']);
    expect(compareRestores({ from: stream, to: later, endedAtToleranceMs: 5 }).differing).toEqual(
      [],
    );
    expect(compareRestores({ from: stream, to: later, endedAtToleranceMs: 2 }).differing).toEqual([
      'sessions',
    ]);
  });
});
