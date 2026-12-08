import { describe, expect, it } from 'vitest';
import type { ChannelEntry, ConversationStore } from '@sheavly/core/store/store.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { announcedFailures } from '../../testing/announced-failures.fake.js';
import { streamEntryAt } from '../../testing/legacy-stream-recording.fake.js';
import { channelsOf, treelessWorld } from '../../testing/treeless-world.fake.js';

async function* entriesOf(entries: readonly ChannelEntry[]): AsyncGenerator<ChannelEntry> {
  yield* entries;
}

async function readAll(params: {
  store: ConversationStore;
  id: ConversationId;
  channel: string;
}): Promise<ChannelEntry[]> {
  const found: ChannelEntry[] = [];

  for await (const entry of params.store
    .channel({ id: params.id, channel: params.channel })
    .read()) {
    found.push(entry);
  }

  return found;
}

/** Adds a copy of the channel `channel` under the name `as`, as a second life with the same start. */
async function addCopy(params: {
  store: ConversationStore;
  id: ConversationId;
  channel: string;
  as: string;
}): Promise<void> {
  const { store, id, channel, as } = params;
  const copied = (await readAll({ store, id, channel })).map((entry) => ({
    ...entry,
    channel: as,
  }));

  await store.addChannel({ id, channel: { channel: as, entries: entriesOf(copied) } });
}

/** The name of a channel of `id` whose first entry opens a sub-agent, that is not the first agent. */
async function subAgentChannel(params: {
  store: ConversationStore;
  id: ConversationId;
}): Promise<string> {
  for (const channel of await params.store.channels(params.id)) {
    const [first] = await readAll({ ...params, channel });
    const node = first?.node;

    if (
      typeof node === 'object' &&
      node !== null &&
      'kind' in node &&
      node.kind === 'agent' &&
      'parent' in node
    ) {
      return channel;
    }
  }

  throw new Error('the conversation has no sub-agent channel');
}

describe('migrating a conversation whose agent channels do not tell which session is which', () => {
  useFixedClock();

  it('fails with ambiguous_channels and writes nothing, when two channels fit one life of a session', async () => {
    const { id, store, conversations, problems } = await treelessWorld();

    await addCopy({
      store,
      id,
      channel: await subAgentChannel({ store, id }),
      as: 'zz9',
    });

    const before = await channelsOf({ store, id });

    expect(await conversations.migrateStored(id)).toEqual({
      outcome: 'failed',
      reason: 'ambiguous_channels',
    });
    expect(await store.channels(id)).not.toContain('tree');
    expect(await channelsOf({ store, id })).toBe(before);
    expect(problems.map(({ kind }) => kind)).toEqual(['pre_channel_started', 'pre_channel_failed']);
    expect(problems.at(-1)).toMatchObject({ reason: 'ambiguous_channels' });
  });

  it('still reopens it, through its stream, which gives it a tree of its own that a later open leaves alone', async () => {
    const { id, store, conversations, problems } = await treelessWorld();

    await addCopy({ store, id, channel: await subAgentChannel({ store, id }), as: 'zz9' });

    expect(await conversations.reopen(id)).toBe(id);
    await conversations.get(id).harness.nodeChannels?.flush();
    expect(await store.channels(id)).toContain('tree');
    await conversations.close(id);
    expect(await conversations.migrateStored(id)).toEqual({ outcome: 'has_channels' });
    expect(problems.map(({ kind }) => kind)).toEqual(['pre_channel_started', 'pre_channel_failed']);
  });
});

describe('migrating a conversation with an agent channel the tree cannot read', () => {
  useFixedClock();

  it('counts it as channels_unmatched, names nothing it holds, and gives the tree all the same', async () => {
    const { id, store, conversations, problems } = await treelessWorld();
    const damaged: ChannelEntry = {
      channel: 'zz8',
      cursor: 's0',
      type: 'opened',
      at: 1,
      node: { kind: 'agent', title: 'private title' },
    };

    await store.addChannel({ id, channel: { channel: 'zz8', entries: entriesOf([damaged]) } });

    expect(await conversations.migrateStored(id)).toEqual({ outcome: 'migrated' });
    expect(await store.channels(id)).toContain('tree');
    expect(problems.at(-1)).toMatchObject({
      kind: 'pre_channel_migrated',
      warnings: [{ kind: 'channels_unmatched', count: 1 }],
    });
    expect(JSON.stringify(problems)).not.toContain('private title');
    expect(JSON.stringify(problems)).not.toContain('zz8');
  });

  it('tells no warning for channels it reads, or for a channel that is no agent’s', async () => {
    const { id, conversations, problems } = await treelessWorld();

    await conversations.migrateStored(id);

    expect(problems.at(-1)).toMatchObject({ kind: 'pre_channel_migrated', warnings: [] });
  });
});

describe('a reopen of a conversation with agent channels and no tree whose migration fails', () => {
  useFixedClock();

  it('goes on through the stream fallback when the store refuses the tree, and the next open adds none', async () => {
    const { id, store, conversations, problems } = await treelessWorld();

    store.refuse = new TypeError('refused');

    expect(await conversations.reopen(id)).toBe(id);
    expect(problems.map(({ kind }) => kind)).toEqual(['pre_channel_started', 'pre_channel_failed']);
    expect(problems.at(-1)).toMatchObject({ reason: 'unexpected' });
    expect(await announcedFailures({ conversations, id })).toHaveLength(1);

    // The reopen wrote a tree of its own, so a later open finds one and tries nothing.
    await conversations.get(id).harness.nodeChannels?.flush();
    await conversations.close(id);
    store.refuse = undefined;
    await conversations.reopen(id);

    expect(store.adds).toBe(1);
    expect(
      problems.map(({ kind }) => kind).filter((kind) => kind.startsWith('pre_channel')),
    ).toEqual(['pre_channel_started', 'pre_channel_failed']);
  });

  it('is refused with the stream’s own error when its stream has a gap, the failure told once: the fallback restore cannot read it either', async () => {
    const { id, store, conversations, problems } = await treelessWorld();

    store.seedStream({ id, entries: [streamEntryAt(0), streamEntryAt(5)] });

    await expect(conversations.reopen(id)).rejects.toMatchObject({
      name: 'StoreError',
      reason: 'failed',
    });
    expect(problems.map(({ kind }) => kind)).toEqual(['pre_channel_started', 'pre_channel_failed']);
    expect(problems.at(-1)).toMatchObject({ reason: 'failed' });
  });
});
