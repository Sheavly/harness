import { describe, expect, it } from 'vitest';
import type { ConversationStore } from '@sheavly/core/store/store.types';
import { callIdSchema, messageIdSchema } from '@sheavly/protocol/message/message.validator';
import type { MessageId } from '@sheavly/protocol/message/message.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { readChannel } from '@sheavly/runtime/testing/stored-channels.fake';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { collect } from '@sheavly/testing/fetch/fake-fetch.fake';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { say, scriptedConversations } from '../../testing/conversations.fake.js';
import { PreChannelStore, preChannelCopyOf } from '../../testing/pre-channel-store.fake.js';
import { nativeConversation } from '../../testing/restore-world.fake.js';
import { idlessCopyOf, ReadCountingStore } from '../../testing/restore-stores.fake.js';
import { announcedFailures } from '../../testing/announced-failures.fake.js';
import { mainChannelOf } from '../../testing/main-channel.fake.js';
import { ranOnePrompt, settledOf } from '../../testing/stored-conversation.fake.js';

/** A new host on `store`: it has run nothing, as one after a restart has not. */
const hostOn = (store: ConversationStore) =>
  scriptedConversations({ store, replies: [say('again')] }).conversations;

const titlesOf = (host: ReturnType<typeof hostOn>, id: ConversationId) =>
  host
    .get(id)
    .harness.sessions.list()
    .map(({ title }) => title);

describe('reopening a conversation that has channels', () => {
  useFixedClock();

  it('reads no entry of its stream, and puts its sessions back', async () => {
    const store = new PreChannelStore();
    const { id, conversations } = await nativeConversation({ store });

    await conversations.close(id);

    const before = store.streamReads;
    const host = hostOn(store);

    await host.reopen(id);

    const { sessions } = host.get(id).harness;

    expect(store.streamReads).toBe(before);
    expect(titlesOf(host, id)).toEqual(['first', 'settled', 'failed']);
    expect(sessions.list().find(({ title }) => title === 'failed')).toMatchObject({
      state: 'failed',
    });
    expect(sessions.releasedStarts()).toHaveLength(2);
  });

  it('reads the stream once for a conversation stored before the channels, to migrate it, and not again', async () => {
    const source = await nativeConversation();

    await source.conversations.close(source.id);

    const store = await preChannelCopyOf({ source: source.store, id: source.id });
    const first = hostOn(store);

    await first.reopen(source.id);
    // The migration reads it (in several passes); the restore after it does not.
    const migrated = store.streamReads;

    expect(migrated).toBeGreaterThan(0);
    expect(titlesOf(first, source.id)).toEqual(['first', 'settled', 'failed']);

    await first.close(source.id);
    await hostOn(store).reopen(source.id);
    expect(store.streamReads).toBe(migrated);
  });

  it('goes on writing the main channel from its end: no gap, no repeat, nothing fails to store, and no stream is made', async () => {
    const store = new MemoryConversationStore();
    const { id, conversations } = await nativeConversation({ crashed: true, store });

    const { harness: first } = conversations.get(id);

    await conversations.close(id);

    const stored = (await mainChannelOf({ store, id, harness: first })).length;
    const host = hostOn(store);

    await host.reopen(id);
    await collect((await host.send({ id, prompt: { text: 'carry on' } })).events);
    await settledOf({ conversations: host, id });

    const { harness } = host.get(id);
    const entries = await mainChannelOf({ store, id, harness });

    expect(await announcedFailures({ conversations: host, id })).toEqual([]);
    expect(await collect(store.legacyStream(id).read())).toEqual([]);
    // The reopened main agent is a node of its own: its channel starts anew, and has no gap.
    expect(entries.map(({ cursor }) => cursor)).toEqual(
      entries.map((_, index) => `s${String(index)}`),
    );
    expect(entries.length).toBeGreaterThan(0);
    expect(stored).toBeGreaterThan(0);
  });

  it('puts the sessions back the same after it was reopened twice', async () => {
    const { store, id, conversations } = await nativeConversation({ crashed: true });

    await conversations.close(id);

    const first = hostOn(store);

    await first.reopen(id);

    const one = first.get(id).harness.sessions.list();

    await first.close(id);

    const second = hostOn(store);

    await second.reopen(id);

    expect(second.get(id).harness.sessions.list()).toEqual(one);
  });
});

describe('reopening a conversation stored before the session id', () => {
  it('puts back its main agent under a new id, written from then on, and its sub-agents as lost: no live session, no report owed', async () => {
    const source = await nativeConversation();

    await source.conversations.close(source.id);

    const store = await idlessCopyOf({ source: source.store, id: source.id });
    const first = hostOn(store);

    await first.reopen(source.id);

    const { sessions, mainSession } = first.get(source.id).harness;

    await first.get(source.id).harness.nodeChannels?.flush();
    await first.get(source.id).harness.treeChannel?.flush();

    expect(sessions.list().map(({ title }) => title)).toEqual(['first']);
    expect(mainSession.id).not.toBe(source.harness.mainSession.id);
    expect(first.messages(source.id).filter(({ role }) => role === 'notice')).toEqual([]);

    const tree = await readChannel({ store, id: source.id, channel: 'tree' });
    const opened = tree.filter(({ type }) => type === 'node_opened').at(-1);

    expect(opened).toMatchObject({ node: { sessionId: mainSession.id } });

    // The next reopen finds the id that was written, and the same main session.
    await first.close(source.id);

    const second = hostOn(store);

    await second.reopen(source.id);
    expect(second.get(source.id).harness.mainSession.id).toBe(mainSession.id);
  });
});

/**
 * A conversation whose main session answered a prompt (under `message`, when given) and started a
 * sub-agent that ran `events` calls, none of them settling its tokens (a summary's call is not the
 * last one that counts), then ended; the host that ran it is closed.
 */
async function closedAfterLongRun(params: { events: number; message?: MessageId }) {
  const store = new ReadCountingStore();
  const { id, conversations } = await ranOnePrompt(store);
  const { sessions, mainSession } = conversations.get(id).harness;

  sessions.resume(mainSession.id);

  if (params.message) sessions.setMessage({ sessionId: mainSession.id, messageId: params.message });

  const child = sessions.startChild({
    parentId: mainSession.id,
    startedByCall: callIdSchema.parse('call-long'),
    title: 'long',
  });

  for (let seq = 0; seq < params.events; seq += 1) {
    sessions.publish({
      sessionId: child.id,
      event: { seq, type: 'usage', usage: { tokens: null, purpose: 'summary' } },
    });
  }

  sessions.end({ id: child.id, state: 'completed' });
  sessions.idle({ id: mainSession.id, outcome: 'completed' });
  await conversations.get(id).harness.nodeChannels?.flush();

  const channel = sessions.nodeIdOf(child.id) ?? '';

  await conversations.close(id);

  return { store, id, child, channel };
}

describe('what a reopen reads of an agent channel', () => {
  it('is its end, never the whole channel', async () => {
    const { store, id, channel } = await closedAfterLongRun({ events: 5_000 });

    expect((await readChannel({ store, id, channel })).length).toBeGreaterThan(5_000);

    store.read.clear();
    await hostOn(store).reopen(id);

    // Windows of 64, then 256, then 1,000 entries, for tokens none of them holds.
    // The few single entries the other steps of a reopen read (the order, the stale nodes) come on top.
    expect(store.read.get(channel)).toBeLessThanOrEqual(64 + 256 + 1_000 + 10);
    expect(store.read.get(channel)).toBeGreaterThan(0);
  });

  it('still names the user message of a sub-agent whose run is longer than the windows: the events of the run carry it too', async () => {
    const message = messageIdSchema.parse('00000000-0000-4000-8000-0000000000a2');
    const { store, id, child } = await closedAfterLongRun({ events: 1_500, message });
    const host = hostOn(store);

    await host.reopen(id);
    expect(host.get(id).harness.sessions.messageOf(child.id)).toBe(message);
  });
});
