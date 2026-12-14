import { describe, expect, it } from 'vitest';
import { ITEM_CHANNEL_FORMAT } from '@sheavly/protocol/channel/channel.constants';
import { readChannel } from '@sheavly/runtime/testing/stored-channels.fake';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { collect } from '@sheavly/testing/fetch/fake-fetch.fake';
import { announcedFailures } from '../../testing/announced-failures.fake.js';
import { say, scriptedConversations } from '../../testing/conversations.fake.js';
import {
  indexOnlyCopyOf,
  PreChannelStore,
  preChannelConversation,
} from '../../testing/pre-channel-store.fake.js';
import { treelessCopyOf } from '../../testing/restore-stores.fake.js';
import { nativeConversation } from '../../testing/restore-world.fake.js';
import { ranOnePrompt } from '../../testing/stored-conversation.fake.js';
import type { StoredChannelsProblem } from '../conversations.types.js';

// The store makes a conversation current at its first read (a store that runs the format chain; the
// fake stands in for the steps that give a stream its channels), so a reopen finds channels and
// builds none of its own, and tells nothing of a migration.

describe('reopening a conversation the chain gave its channels', () => {
  it('finds the tree and the main agent with the prompts it was asked, and tells nothing', async () => {
    const { store, id, conversations, problems } = await preChannelConversation();

    await conversations.reopen(id);

    const main = await readChannel({ store, id, channel: 'a1' });

    expect(await store.channels(id)).toContain('tree');
    expect(main[0]).toMatchObject({ type: 'opened', format: ITEM_CHANNEL_FORMAT });
    expect(main.find((entry) => entry.type === 'run_started')).toMatchObject({ text: 'ask 0' });
    expect(main.at(-1)).toMatchObject({ type: 'closed' });
    // One set, made by the chain at the first read, and none by the host.
    expect(store.creates).toBe(1);
    expect(problems).toEqual([]);
    expect(await announcedFailures({ conversations, id })).toEqual([]);
  });

  it('goes on from the chain’s set: a new main agent past a1, the tree never closed, order past the stamps', async () => {
    const { store, id, conversations } = await preChannelConversation({ prompts: 2 });

    await conversations.reopen(id);
    await conversations.get(id).harness.nodeChannels?.flush();

    const { sessions, mainSession } = conversations.get(id).harness;
    const made = await readChannel({ store, id, channel: 'a1' });
    const added = await readChannel({ store, id, channel: 'a2' });
    const tree = await readChannel({ store, id, channel: 'tree' });
    const orders = (entries: typeof made) =>
      entries.map((entry) => (typeof entry.order === 'number' ? entry.order : -1));

    expect(sessions.nodeIdOf(mainSession.id)).toBe('a2');
    expect(Math.min(...orders(added))).toBeGreaterThan(Math.max(...orders(made)));
    expect(tree.some((entry) => entry.type === 'closed')).toBe(false);
    expect(tree.filter((entry) => entry.type === 'node_opened')).toHaveLength(2);

    await collect((await conversations.send({ id, prompt: { text: 'again' } })).events);
    await conversations.close(id);
    await conversations.reopen(id);

    expect(conversations.get(id).harness.sessions.nodeIdOf(mainSession.id)).not.toBe('a1');
  });

  it('adds only the new main agent to the tree: no restart notice, no repair of the chain’s nodes', async () => {
    const { store, id, conversations } = await preChannelConversation();

    await conversations.reopen(id);

    const types = (await readChannel({ store, id, channel: 'tree' })).map(({ type }) => type);

    expect(types).not.toContain('server_restarted');
    expect(types.filter((type) => type === 'node_closed')).toHaveLength(1);
    expect(types.filter((type) => type === 'node_opened')).toHaveLength(2);
  });

  it('is made current once when two reopens arrive together', async () => {
    const { store, id, conversations } = await preChannelConversation();

    await Promise.all([conversations.reopen(id), conversations.reopen(id)]);

    expect(store.creates).toBe(1);
  });

  it('leaves a conversation that has channels alone, and builds nothing', async () => {
    const store = new PreChannelStore();
    const { id, conversations } = await ranOnePrompt(store);
    const problems: string[] = [];
    const next = scriptedConversations({
      store,
      replies: [say('two')],
      onStoredChannelsProblem: ({ kind }) => problems.push(kind),
    });

    await conversations.close(id);
    await next.conversations.reopen(id);

    expect(store.historyReads).toBe(0);
    expect(store.creates).toBe(0);
    expect(problems).toEqual([]);
  });

  it('does nothing for a conversation with no stream, and reopens it as it was', async () => {
    const { store, id } = await preChannelConversation();
    const empty = await indexOnlyCopyOf({ source: store, id });
    const problems: StoredChannelsProblem[] = [];

    const next = scriptedConversations({
      store: empty,
      replies: [],
      onStoredChannelsProblem: (problem) => problems.push(problem),
    });

    expect(await next.conversations.reopen(id)).toBe(id);
    expect(empty.creates).toBe(0);
    expect(empty.historyReads).toBe(0);
    // No tree to restore from: the empty log is told, and nothing else.
    expect(problems).toEqual([
      { id, kind: 'restore_gaps', lostSessions: 0, factsUnknown: 0, noUsableTree: true },
    ]);
  });
});

describe('reopening a conversation with no usable tree, which the chain could not take', () => {
  useFixedClock();

  /** A kept conversation with its agent channels and its stream, and no tree; nothing builds one. */
  async function halfForm() {
    const source = await nativeConversation();

    await source.conversations.close(source.id);

    const store = await treelessCopyOf({ source: source.store, id: source.id });

    store.chainEnabled = false;

    return { id: source.id, store };
  }

  it('opens with an empty log and says so once, reading no stream, with its history intact', async () => {
    const { id, store } = await halfForm();
    const problems: StoredChannelsProblem[] = [];
    const { conversations } = scriptedConversations({
      store,
      replies: [say('carry on')],
      onStoredChannelsProblem: (problem) => problems.push(problem),
    });

    expect(await conversations.reopen(id)).toBe(id);

    expect(store.streamReads).toBe(0);
    expect(problems.filter(({ kind }) => kind === 'restore_gaps')).toEqual([
      { id, kind: 'restore_gaps', lostSessions: 0, factsUnknown: 0, noUsableTree: true },
    ]);
    // Its sessions are lost; its history is not.
    expect(conversations.get(id).harness.sessions.list()).toHaveLength(1);
    expect(conversations.messages(id).length).toBeGreaterThan(0);
  });

  it('takes the next prompt, and closes', async () => {
    const { id, store } = await halfForm();
    const { conversations } = scriptedConversations({ store, replies: [say('carry on')] });

    await conversations.reopen(id);
    await collect((await conversations.send({ id, prompt: { text: 'and now' } })).events);

    expect(conversations.messages(id).at(-1)).toMatchObject({
      role: 'assistant',
      content: 'carry on',
    });
    await expect(conversations.close(id)).resolves.toBeUndefined();
    expect(store.streamReads).toBe(0);
    // The new main agent is on a tree of its own, so the next reopen has one to restore from.
    expect((await readChannel({ store, id, channel: 'tree' })).map(({ type }) => type)).toEqual(
      expect.arrayContaining(['opened', 'node_opened']),
    );
  });
});
