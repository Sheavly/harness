import { describe, expect, it, vi } from 'vitest';
import { StoreError } from '@sheavly/core/errors/store.errors';
import { collect } from '@sheavly/testing/fetch/fake-fetch.fake';
import { readChannel, shapeOf } from '@sheavly/runtime/testing/stored-channels.fake';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { isConversationChannel } from '@sheavly/protocol/channel/channel.utils';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { SubscribeFrame } from '@sheavly/protocol/subscription/subscription.types';
import { announcedFailures } from '../../testing/announced-failures.fake.js';
import { requestOf } from '../../testing/subscription-world.fake.js';
import { say, scriptedConversations as setup } from '../../testing/conversations.fake.js';
import { ranOnePrompt } from '../../testing/stored-conversation.fake.js';
import type { Conversations } from '../conversations.service.js';
import { announceChannelFailures } from '../lifecycle.helper.js';

const entriesOf = async (params: {
  store: MemoryConversationStore;
  id: ConversationId;
  channel: string;
}) => readChannel(params);

/**
 * The conversation's node channels: every stored channel but the conversation's own (the tree's and
 * usage's), which have their own tests.
 */
const nodeChannelsOf = async (params: { store: MemoryConversationStore; id: ConversationId }) =>
  (await params.store.channels(params.id)).filter((channel) => !isConversationChannel(channel));

/** Lets every write of the conversation's node channels finish, as an app waits for its disk. */
async function written(conversations: Conversations, id: ConversationId) {
  await conversations.get(id).harness.nodeChannels?.flush();
}

type Log = ReturnType<MemoryConversationStore['channel']>;

/**
 * A memory store whose channel logs a test can change, to make a disk misbehave: `wrap` gets each
 * channel's real log and the channel's name, and returns the log the store hands out. The stream
 * and everything else are the memory store's own.
 */
class WrappedChannels extends MemoryConversationStore {
  wrap: (params: { channel: string; log: Log }) => Log = ({ log }) => log;

  override channel(params: Parameters<MemoryConversationStore['channel']>[0]) {
    return this.wrap({ channel: params.channel, log: super.channel(params) });
  }
}

/** A log that says what it holds and reads as `log` does, and appends as `append` says. */
const appendingAs = (log: Log, append: Log['append']): Log => ({
  head: () => log.head(),
  read: (from) => log.read(from),
  append,
});

/** A store whose channel writes all fail once `fill` is called, as a full disk's would. */
const failingChannels = () => {
  const store = new WrappedChannels();
  let full = false;

  store.wrap = ({ log }) =>
    appendingAs(log, async (entry) => {
      if (full) throw new StoreError({ reason: 'failed', message: 'disk gone' });

      await log.append(entry);
    });

  return { store, fill: () => (full = true) };
};

/** A conversation that ran a prompt, then another whose channel writes all failed. */
async function ranWhenDiskFilled() {
  const { store, fill } = failingChannels();
  const { conversations } = setup({ store, replies: [say('one'), say('two'), say('three')] });
  const id = await conversations.start();

  await collect((await conversations.send({ id, prompt: { text: 'first' } })).events);
  fill();
  await collect((await conversations.send({ id, prompt: { text: 'second' } })).events);

  return { id, conversations };
}

/**
 * A store whose channel writes take a while, as a disk does, so a conversation being closed is
 * still writing its last entry when something else reads: a memory store is too quick to show it.
 */
const slowChannels = () => {
  const store = new WrappedChannels();

  store.wrap = ({ log }) =>
    appendingAs(log, async (entry) => {
      await new Promise<void>((resolve) => setTimeout(resolve, 20));
      await log.append(entry);
    });

  return store;
};

/** Makes the channels of `store` that `damaged` names unreadable, as a file with a damaged line is. */
function damageChannels(params: { store: WrappedChannels; damaged: (channel: string) => boolean }) {
  params.store.wrap = ({ channel, log }) =>
    params.damaged(channel)
      ? {
          append: async () => undefined,
          head: () =>
            Promise.reject(
              new StoreError({ reason: 'failed', message: 'Stored channel file is damaged' }),
            ),
          read: () => {
            throw new StoreError({ reason: 'failed', message: 'Stored channel file is damaged' });
          },
        }
      : log;
}

/** Stores the channel of a command that was running when the process ended: opened, never closed. */
async function storeOpenCommand(params: { store: MemoryConversationStore; id: ConversationId }) {
  await params.store.channel({ id: params.id, channel: 'other-node' }).append({
    channel: 'other-node',
    type: 'opened',
    cursor: 'b0',
    at: 1,
    node: { id: 'other-node', title: 'x' },
  });
}

/** A new host on `store`, as a restarted server has, with conversation `id` reopened and written. */
async function reopenedHost(params: {
  store: MemoryConversationStore;
  id: ConversationId;
  reply: string;
}) {
  const host = setup({ store: params.store, replies: [say(params.reply)] });

  await host.conversations.reopen(params.id);
  await written(host.conversations, params.id);

  return host;
}

/** A conversation that ran a prompt and whose process then ended, with nothing closed. */
async function stoppedConversation(store: MemoryConversationStore) {
  const first = await ranOnePrompt(store);

  await written(first.conversations, first.id);

  return { id: first.id, first };
}

describe('a conversation’s node channels in its store', () => {
  it('stores the main agent’s channel as the conversation runs', async () => {
    const store = new MemoryConversationStore();
    const { id } = await stoppedConversation(store);
    const [channel] = await nodeChannelsOf({ store, id });

    expect(await nodeChannelsOf({ store, id })).toHaveLength(1);

    const entries = await entriesOf({ store, id, channel: channel ?? '' });

    // The prompt ran (the agent was running, then idle again): each change is an entry, and so is
    // each event of the run, all in order and with no gap, and the channel is not closed while the
    // conversation lives.
    expect(entries[0]).toMatchObject({ type: 'opened', cursor: 's0', node: { kind: 'agent' } });
    expect(entries.map((each) => each.cursor)).toEqual(
      entries.map((_each, index) => `s${String(index)}`),
    );
    expect(entries.map((each) => each.type)).toContain('event');
    expect(entries.filter((each) => each.type !== 'event').at(-1)).toMatchObject({
      type: 'updated',
      node: { state: 'idle' },
    });
    expect(entries.map((each) => each.type)).not.toContain('closed');
  });

  it('leaves the channel of the agent open when the conversation is closed: a reopen goes on with it', async () => {
    const store = new MemoryConversationStore();
    const { id, first } = await stoppedConversation(store);
    const [channel] = await nodeChannelsOf({ store, id });
    const before = await entriesOf({ store, id, channel: channel ?? '' });

    await first.conversations.close(id);

    expect(await entriesOf({ store, id, channel: channel ?? '' })).toEqual(before);
    expect(before.map((each) => each.type)).not.toContain('closed');
  });

  it('waits for a conversation being closed before it reopens it: its channel is written to the end, goes on and is not lost', async () => {
    const store = slowChannels();
    const { id, first } = await stoppedConversation(store);
    const [channel] = await nodeChannelsOf({ store, id });

    // Not awaited in between: the reopen starts while the close is still writing.
    await Promise.all([first.conversations.close(id), first.conversations.reopen(id)]);

    const entries = await entriesOf({ store, id, channel: channel ?? '' });

    expect(entries.map((each) => each.type)).not.toContain('closed');
    expect(await nodeChannelsOf({ store, id })).toEqual([channel]);
    // Reopened, with no failure announced for the close the reopen came too early for.
    expect(await announcedFailures({ conversations: first.conversations, id })).toEqual([]);
  });

  it('has written what the conversation told when a close whose release throws reports it', async () => {
    const store = slowChannels();
    const { id, first } = await stoppedConversation(store);
    const [channel] = await nodeChannelsOf({ store, id });
    const live = first.conversations.get(id);

    live.dispose = () => Promise.reject(new Error('cannot release'));
    await expect(first.conversations.close(id)).rejects.toThrow('cannot release');

    // A reopen waits for this close, so what the stopped conversation wrote must be there by now:
    // the agent's last change, and the index saying the conversation is closed.
    const entries = await entriesOf({ store, id, channel: channel ?? '' });

    expect(entries.filter((each) => each.type !== 'event').at(-1)).toMatchObject({
      type: 'updated',
      node: { state: 'idle' },
    });
    expect(await first.conversations.listStored()).toMatchObject([{ id, status: 'closed' }]);
  });

  it('reopens a conversation whose channel file is damaged, and says so once on its stream', async () => {
    const store = new WrappedChannels();
    const { id } = await stoppedConversation(store);
    const [damaged] = await nodeChannelsOf({ store, id });

    damageChannels({ store, damaged: (channel) => channel === damaged });

    const second = setup({ store, replies: [say('two')] });

    // The stream is intact, so the conversation reopens: a channel is not the record.
    expect(await second.conversations.reopen(id)).toBe(id);
    // The damaged channel is the main agent's, which cannot be gone on from: the main agent gets
    // a new node and channel, and the damaged one, which cannot be closed as lost either, is
    // announced once.
    expect(await announcedFailures({ conversations: second.conversations, id })).toEqual([
      'A stored node channel could not be closed as lost, and reads as it was left (first: Stored channel file is damaged)',
    ]);
  });

  it('says the channels it could not close in one announcement however many are damaged', async () => {
    const store = new WrappedChannels();
    const { id } = await stoppedConversation(store);

    // Two more stored nodes the conversation does not go on with, whose channels are damaged too.
    for (const channel of ['other-node', 'third-node']) {
      await store.channel({ id, channel }).append({
        channel,
        type: 'opened',
        cursor: 's0',
        at: 1,
        node: { id: channel, title: 'x' },
      });
    }

    damageChannels({
      store,
      damaged: (channel) => channel === 'other-node' || channel === 'third-node',
    });

    const second = setup({ store, replies: [say('two')] });

    await second.conversations.reopen(id);

    const heard = await announcedFailures({ conversations: second.conversations, id });

    expect(heard).toHaveLength(1);
    expect(heard[0]).toMatch(/^2 stored node channels could not be closed as lost/);
  });

  it('leaves a channel of a form this release does not know as it is when it reopens, and says so once on its stream', async () => {
    const store = new MemoryConversationStore();
    const { id } = await stoppedConversation(store);
    const newer = {
      channel: 'newer-node',
      type: 'opened',
      cursor: 's0',
      at: 1,
      format: 2,
      node: { id: 'newer-node', kind: 'agent', title: 'x', state: 'running', startedAt: 1 },
    };

    await store.channel({ id, channel: 'newer-node' }).append(newer);

    const second = setup({ store, replies: [say('two')] });

    expect(await second.conversations.reopen(id)).toBe(id);
    // Not closed as lost: it is data of a newer release, and appending to it could damage it.
    expect(await entriesOf({ store, id, channel: 'newer-node' })).toEqual([newer]);
    expect(await announcedFailures({ conversations: second.conversations, id })).toEqual([
      'A stored node channel of a form this release does not know was left as it is: a newer release wrote it',
    ]);

    // A subscription refuses to read it as another form: it ends as failed, with no entry of it.
    const subscription = await second.conversations.subscribe({
      id,
      request: requestOf('newer-node', 'start'),
    });
    const frames: SubscribeFrame[] = [];

    for await (const frame of subscription.frames()) frames.push(frame);

    expect(frames.map((frame) => frame.type)).toEqual(['end']);
    expect(frames[0]).toMatchObject({ type: 'end', reason: 'failed' });
  });

  it('announces a channel write that fails while the conversation runs, once, and ends no run', async () => {
    // The run still completes, and so does the next: a channel is derived from the history the
    // keeper stores, so only the keeper's failure refuses a prompt.
    const { id, conversations } = await ranWhenDiskFilled();

    await written(conversations, id);

    const heard = await announcedFailures({ conversations, id });

    expect(heard).toHaveLength(1);
    expect(heard[0]).toContain('disk gone');
    expect(conversations.get(id).harness.nodeChannels?.failure).toBeDefined();
    await expect(conversations.send({ id, prompt: { text: 'third' } })).resolves.toBeDefined();
  });

  it('announces, when a conversation becomes live, a channel write that failed while it was being built', async () => {
    const { id, conversations } = await ranWhenDiskFilled();
    const live = conversations.get(id);

    await live.harness.nodeChannels?.flush();

    // `start` and `reopen` call this once the conversation is live, for a failure that came before
    // there was a feed to say it on: it names the failure the writer holds. The writer already
    // announced this one live, so a spy counts only what this call asks the registry to publish.
    const publish = vi.spyOn(live.harness.sessions, 'publish');

    announceChannelFailures({ live, repairs: [], onUnpublished: () => undefined });

    expect(publish).toHaveBeenCalledTimes(1);
    expect(publish).toHaveBeenCalledWith(
      expect.objectContaining({
        event: expect.objectContaining({
          type: 'storage_failed',
          error: expect.stringContaining('disk gone') as string,
        }) as object,
      }),
    );
  });

  it('goes on with the channel of the agent a stopped process left open when the conversation is reopened: nothing is closed and no channel is added', async () => {
    const store = new MemoryConversationStore();
    const { id } = await stoppedConversation(store);
    const [old] = await nodeChannelsOf({ store, id });
    const before = await entriesOf({ store, id, channel: old ?? '' });
    // A new host on the same store: the first process is gone, and never closed anything.
    const second = setup({ store, replies: [say('two')] });

    await second.conversations.reopen(id);
    await written(second.conversations, id);

    // The agent was idle and goes on as it was, under its node: it has the channel it had.
    expect(await entriesOf({ store, id, channel: old ?? '' })).toEqual(before);
    expect(await nodeChannelsOf({ store, id })).toEqual([old]);
  });

  it('closes as lost the channel of a node the reopened conversation does not go on with', async () => {
    const store = new MemoryConversationStore();
    const { id } = await stoppedConversation(store);

    // A command the stopped process started: its process died with it.
    await storeOpenCommand({ store, id });
    await reopenedHost({ store, id, reply: 'two' });

    const entries = await entriesOf({ store, id, channel: 'other-node' });

    expect(entries.at(-1)).toMatchObject({ type: 'closed', state: 'lost' });
    expect(entries.at(-1)).not.toHaveProperty('outcome');
  });

  it('writes nothing more when it is reopened again: the agent’s channel stays as it was, and what was closed as lost is not closed twice', async () => {
    const store = new MemoryConversationStore();
    const { id } = await stoppedConversation(store);
    const [old] = await nodeChannelsOf({ store, id });

    await storeOpenCommand({ store, id });

    const second = await reopenedHost({ store, id, reply: 'two' });

    await second.conversations.close(id);

    const afterFirstReopen = {
      agent: await entriesOf({ store, id, channel: old ?? '' }),
      other: await entriesOf({ store, id, channel: 'other-node' }),
    };
    const third = setup({ store, replies: [say('three')] });

    await third.conversations.reopen(id);
    await written(third.conversations, id);

    expect(await entriesOf({ store, id, channel: old ?? '' })).toEqual(afterFirstReopen.agent);
    expect(await entriesOf({ store, id, channel: 'other-node' })).toEqual(afterFirstReopen.other);
    expect(afterFirstReopen.other.filter((each) => each.type === 'closed')).toHaveLength(1);
  });

  it('reopens a conversation whose channel is at its limit and cannot be closed', async () => {
    // How much room the first line of the agent's channel takes, from a run on a store with no limit.
    const measured = new MemoryConversationStore();
    const { id: measuredId } = await stoppedConversation(measured);
    const [measuredChannel] = await nodeChannelsOf({ store: measured, id: measuredId });
    const [opened] = await entriesOf({
      store: measured,
      id: measuredId,
      channel: measuredChannel ?? '',
    });
    const line = Buffer.byteLength(JSON.stringify(opened)) + 1;

    // A store with room for that line and no more: the agent's later changes are refused, so the
    // channel holds only `opened`, and the entry that would close it is refused too.
    const store = new MemoryConversationStore({ limits: { channelBytes: line } });
    const { id } = await stoppedConversation(store);
    const [channel] = await nodeChannelsOf({ store, id });
    const second = setup({ store, replies: [say('two')] });

    expect(await second.conversations.reopen(id)).toBe(id);
    expect(shapeOf(await entriesOf({ store, id, channel: channel ?? '' }))).toEqual(['opened s0']);
  });
});
