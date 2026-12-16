import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { ChannelEntry } from '@sheavly/core/store/store.types';
import { compareEntryOrder } from '@sheavly/protocol/channel/channel.utils';
import { channelEntrySchema } from '@sheavly/protocol/channel/channel.validator';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { applyTreeEntry, emptyTree } from '@sheavly/protocol/tree/tree.utils';
import { treeChannelEntrySchema } from '@sheavly/protocol/tree/tree.validator';
import { lines } from '@sheavly/runtime/testing/channel-log.fake';
import { oldStreamOf } from '@sheavly/runtime/testing/old-stream.fake';
import { conversationFilesOf } from '@sheavly/storage/conversation-format/conversation-files.helper';
import { PreChannelError } from '@sheavly/runtime/errors/pre-channel.errors';
import { PreChannelBuilder } from '@sheavly/runtime/migration/pre-channel/pre-channel-builder.service';
import type { PreChannelSources } from '@sheavly/runtime/migration/pre-channel/pre-channel.types';
import { FileConversationStore } from '@sheavly/storage/conversation-store/conversation-store.service';
import { describe, expect, it } from 'vitest';
import { preChannelConversation } from '../../testing/pre-channel-conversation.fake.js';
import { useSubAgentRuns } from '../../testing/sub-agent-run.fake.js';

// Layer B end to end at the store: the real stored files of a conversation of the releases before
// the channel layout, read through the step's own readers, built into channels and handed to the
// real `createChannels`. The host's reopen is not here; the items asserted are what a reader of
// the channels draws the transcript from.

const runs = useSubAgentRuns();

type World = Awaited<ReturnType<typeof preChannelConversation>>;

const refuseProblem = (problem: { message: string }): never => {
  throw new Error(`a stored file is unusable: ${problem.message}`);
};

async function stored() {
  const world = await preChannelConversation({ run: await runs.ranFirst() });
  const store = new FileConversationStore({ folder: world.workspace, onProblem: refuseProblem });
  const [conversation] = (await store.list()).filter((each) => each.id === world.id);

  if (!conversation) throw new Error('the conversation is not listed');

  const files = conversationFilesOf({ id: world.id, folder: world.conversation, store });
  const sources: PreChannelSources = {
    conversation,
    stream: () => oldStreamOf(files),
    history: () => store.history({ id: world.id }).read(),
  };

  return { world, store, sources };
}

/** A stored conversation whose channels were built and created in its store. */
async function created() {
  const { world, store, sources } = await stored();
  const set = await PreChannelBuilder.build(sources);
  const outcome = await store.createChannels({ id: world.id, channels: set.channels });

  return { world, store, sources, set, outcome };
}

/** What `source` yields, to its end. */
async function collected<T>(source: AsyncIterable<T>): Promise<T[]> {
  const list: T[] = [];

  for await (const item of source) list.push(item);

  return list;
}

/** Every stored channel of conversation `id`, oldest first, by name. */
async function channelsOf(params: {
  store: FileConversationStore;
  id: ConversationId;
}): Promise<Map<string, ChannelEntry[]>> {
  const { store, id } = params;
  const read = new Map<string, ChannelEntry[]>();

  for (const channel of (await store.channels(id)).sort()) {
    const entries: ChannelEntry[] = [];

    for await (const entry of store.channel({ id, channel }).read('start')) entries.push(entry);

    read.set(channel, entries);
  }

  return read;
}

/** The files the releases before channels wrote, as bytes: the originals a migration never touches. */
async function originalsOf(world: World): Promise<Record<string, string>> {
  const { conversation } = world;
  const files = [
    'index.json',
    'stream.jsonl',
    'history.jsonl',
    ...(await readdir(path.join(conversation, 'agents'))).map((name) => `agents/${name}`),
    ...(await readdir(path.join(conversation, 'outputs'))).map((name) => `outputs/${name}`),
  ];
  const contents = await Promise.all(
    files.map((file) => readFile(path.join(conversation, file), 'utf8')),
  );

  return Object.fromEntries(files.map((file, index) => [file, contents[index] ?? '']));
}

const textsOf = (entries: ChannelEntry[]) =>
  entries.flatMap((entry) => {
    const parsed = channelEntrySchema.parse(entry);

    if (parsed.type === 'run_started') return [`run: ${parsed.text ?? ''}`];

    return parsed.type === 'item' && parsed.item.kind === 'message'
      ? [`message: ${parsed.item.text}`]
      : [];
  });

describe('the channels built from a conversation stored before the channel layout, created in its store', () => {
  it('lists the main agent, the sub-agent and the command on the tree, with short ids, kinds and states', async () => {
    const { world, store, set, outcome } = await created();

    expect(outcome).toEqual({ created: true });

    const read = await channelsOf({ store, id: world.id });
    const tree = (read.get('tree') ?? []).map((entry) => treeChannelEntrySchema.parse(entry));
    const view = tree.reduce(
      (folded, entry) => applyTreeEntry({ tree: folded, entry }),
      emptyTree(),
    );

    expect([...read.keys()].sort()).toEqual(['a1', 'a2', 'c3', 'tree']);
    expect(view.nodes.map(({ id, kind, parent, state }) => [id, kind, parent, state])).toEqual([
      ['a1', 'agent', undefined, 'completed'],
      ['a2', 'agent', 'a1', 'completed'],
      ['c3', 'command', 'a1', 'completed'],
    ]);
    expect(tree.at(-1)?.type).not.toBe('closed');
    expect(set.report()).toMatchObject({ ok: true, complete: true, unmapped: 0, unreadable: 0 });
  });

  it('gives the main agent the user’s prompt and the assistant’s text of the history, in order', async () => {
    const { world, store } = await created();
    const main = (await channelsOf({ store, id: world.id })).get('a1') ?? [];
    const texts = textsOf(main);

    expect(main[0]).toMatchObject({ type: 'opened', format: 1, node: { id: 'a1', kind: 'agent' } });
    expect(main.at(-1)).toMatchObject({ type: 'closed', state: 'completed' });
    expect(texts[0]).toMatch(/^run: .*Inspect the project/u);
    expect(texts.findIndex((text) => text.includes('Reading the notes.'))).toBeGreaterThan(0);
  });

  it('gives the sub-agent a channel whose spawnedAt names exactly the entry of the main agent’s that was its newest when the sub-agent appeared', async () => {
    const { world, store } = await created();
    const read = await channelsOf({ store, id: world.id });
    const main = read.get('a1') ?? [];
    const placed = (node: string) => {
      const spawned = read.get(node)?.[0]?.spawnedAt;
      const cursor =
        typeof spawned === 'object' && spawned !== null && 'cursor' in spawned
          ? String(spawned.cursor)
          : '';

      return main.findIndex((entry) => entry.cursor === cursor);
    };
    const launched = (node: string) =>
      main.findIndex((entry) => {
        const parsed = channelEntrySchema.parse(entry);

        return (
          parsed.type === 'item' &&
          parsed.item.kind === 'tool_call' &&
          parsed.item.task?.nodeId === node
        );
      });

    const shown = lines(main);
    const [child, command] = [placed('a2'), placed('c3')];

    expect(read.get('a2')?.[0]).toMatchObject({ type: 'opened', spawnedAt: { channel: 'a1' } });
    // The sub-agent appeared in the first run, after the text and the usage the model had written and
    // before its tool call settled: its spawn point is that usage event, two entries before the
    // tool item that launched it (the turn's end lies between).
    expect(shown.slice(child, child + 2)).toEqual(['event usage', 'event turn_end']);
    expect(child).toBe(launched('a2') - 2);
    // The command started after the second run's `done`, which was the newest entry then: a spawn
    // after two told runs, with the entry after it (the idle snapshot) and the third run's start next.
    expect(shown.slice(command, command + 3)).toEqual(['event done', 'updated', 'run_started']);
    expect(shown.slice(0, command).filter((line) => line === 'run_started')).toHaveLength(2);
  });

  it('makes the command’s channel its opening and its end at the bytes of its output, which stay where they were', async () => {
    const { world, store, sources } = await stored();
    const before = await originalsOf(world);

    await store.createChannels({
      id: world.id,
      channels: (await PreChannelBuilder.build(sources)).channels,
    });

    const command = (await channelsOf({ store, id: world.id })).get('c3') ?? [];
    const bytes = Buffer.byteLength(await readFile(world.outputLog, 'utf8'));

    expect(command.map((entry) => [entry.cursor, entry.type])).toEqual([
      ['b0', 'opened'],
      [`b${String(bytes)}`, 'closed'],
    ]);
    expect(command[0]).toMatchObject({ node: { kind: 'command', command: 'make' } });
    expect(command[1]).toMatchObject({ state: 'completed', exitCode: 0 });
    expect(await originalsOf(world)).toEqual(before);
  });

  it('stamps every entry of the set with an order no other has, that puts the channels in the stream’s order', async () => {
    const { world, store } = await created();
    const read = await channelsOf({ store, id: world.id });
    const all = [...read].flatMap(([channel, entries]) =>
      entries.map((entry) => ({
        channel,
        cursor: entry.cursor,
        at: entry.at,
        order: Number(entry.order),
      })),
    );
    const orders = all.map(({ order }) => order);

    expect(orders.every((order) => Number.isSafeInteger(order) && order >= 0)).toBe(true);
    expect(new Set(orders).size).toBe(orders.length);

    for (const entries of read.values()) {
      const own = entries.map((entry) => Number(entry.order));

      expect(own).toEqual([...own].sort((a, b) => a - b));
    }

    // The tree opens the conversation and the main agent's channel closes it.
    const sorted = [...all].sort((a, b) => compareEntryOrder({ a, b }));

    expect(sorted[0]).toMatchObject({ channel: 'tree', cursor: 's0' });
    expect(sorted.at(-1)).toMatchObject({ channel: 'a1' });
  });

  it('changes nothing when it is created again, and the report has no problem', async () => {
    const { world, store, sources, set } = await created();
    const first = await channelsOf({ store, id: world.id });
    const again = await PreChannelBuilder.build(sources);

    await expect(store.createChannels({ id: world.id, channels: again.channels })).resolves.toEqual(
      {
        created: false,
      },
    );
    expect(await channelsOf({ store, id: world.id })).toEqual(first);
    expect(set.report().problems).toEqual([]);
  });

  it('creates nothing, and leaves the originals as they were, when the stream stops agreeing with itself', async () => {
    const { world, store, sources } = await stored();
    const before = await originalsOf(world);
    const [first] = await collected(sources.stream());
    let reads = 0;
    // The stream a second pass reads has lost the main agent's events: its channel cannot hold what a child names.
    const changing: PreChannelSources = {
      ...sources,
      async *stream() {
        reads += 1;

        for await (const entry of sources.stream()) {
          if (reads === 1 || entry.kind !== 'event' || entry.sessionId !== first?.sessionId) {
            yield entry;
          }
        }
      },
    };
    const set = await PreChannelBuilder.build(changing);
    const attempt = store.createChannels({ id: world.id, channels: set.channels });

    await expect(attempt).rejects.toBeDefined();
    expect(await store.channels(world.id)).toEqual([]);
    expect(await originalsOf(world)).toEqual(before);
    expect(set.report()).toMatchObject({ ok: false });
    expect(set.report().problems.length).toBeGreaterThan(0);
  });

  it('ends a channel with a typed error that names no content, which the store turns into no set', async () => {
    const { world, store, sources } = await stored();
    let reads = 0;
    const failing: PreChannelSources = {
      ...sources,
      stream: () => {
        reads += 1;

        if (reads > 1) throw new Error(`${world.workspace}: Inspect the project`);

        return sources.stream();
      },
    };
    const attempt = store.createChannels({
      id: world.id,
      channels: (await PreChannelBuilder.build(failing)).channels,
    });

    await expect(attempt).rejects.toBeDefined();
    expect(await store.channels(world.id)).toEqual([]);

    reads = 0;

    const set = await PreChannelBuilder.build(failing);
    const [, agent] = set.channels;
    const caught = agent
      ? await collected(agent.entries).catch((caughtError: unknown) => caughtError)
      : undefined;

    expect(caught).toBeInstanceOf(PreChannelError);
    expect(caught).toMatchObject({ reason: 'stream_unreadable', channel: 'a1' });
    expect(caught instanceof Error && caught.message).not.toMatch(/Inspect|\//u);
    expect(set.report()).toMatchObject({ ok: false, unreadable: 1 });
  });
});
