import { afterEach, describe, expect, it, vi } from 'vitest';
import { StoreError } from '@sheavly/core/errors/store.errors';
import { ITEM_CHANNEL_FORMAT } from '@sheavly/protocol/channel/channel.constants';
import { PreChannelError } from '@sheavly/runtime/errors/pre-channel.errors';
import { PreChannelBuilder } from '@sheavly/runtime/migration/pre-channel/pre-channel-builder.service';
import { readChannel } from '@sheavly/runtime/testing/stored-channels.fake';
import { collect } from '@sheavly/testing/fetch/fake-fetch.fake';
import { announcedFailures } from '../../testing/announced-failures.fake.js';
import { say, scriptedConversations } from '../../testing/conversations.fake.js';
import { PreChannelStore, preChannelConversation } from '../../testing/pre-channel-store.fake.js';
import { ranOnePrompt } from '../../testing/stored-conversation.fake.js';

/** What a refusal's message holds that must reach neither the log nor a client. */
const PRIVATE = '/private/secret-folder';

afterEach(() => vi.restoreAllMocks());

/** Makes the report of every set the builders make throw, as a bug in counting would. */
function reportsThrow(): void {
  const build = PreChannelBuilder.build.bind(PreChannelBuilder);

  vi.spyOn(PreChannelBuilder, 'build').mockImplementation(async (sources) => {
    const set = await build(sources);

    return {
      ...set,
      report: () => {
        throw new TypeError(`report broke ${PRIVATE}`);
      },
    };
  });
}

describe('reopening a conversation stored before the channel layout', () => {
  it('gives it its channels first: the tree and the main agent, with the prompts it was asked', async () => {
    const { store, id, conversations, problems } = await preChannelConversation();

    expect(await store.channels(id)).toEqual([]);
    await conversations.reopen(id);

    const names = await store.channels(id);
    const main = await readChannel({ store, id, channel: 'a1' });

    expect(names).toContain('tree');
    expect(main[0]).toMatchObject({ type: 'opened', format: ITEM_CHANNEL_FORMAT });
    expect(main.find((entry) => entry.type === 'run_started')).toMatchObject({ text: 'ask 0' });
    expect(main.find((entry) => entry.type === 'item')).toMatchObject({
      item: { kind: 'message', text: 'one' },
    });
    expect(main.at(-1)).toMatchObject({ type: 'closed' });
    expect(problems.map(({ kind }) => kind)).toEqual([
      'pre_channel_started',
      'pre_channel_migrated',
    ]);
    expect(problems[1]).toMatchObject({ unjoinedPrompts: 0, lostNodes: 0, warnings: [] });
    expect(await announcedFailures({ conversations, id })).toEqual([]);
  });

  it('tells how many stream entries the store skipped as a warning of the migration, and migrates', async () => {
    const { store, id, conversations, problems } = await preChannelConversation();

    store.skipped = ['output_continuation', 'harness_notice'];
    await conversations.reopen(id);

    expect(await store.channels(id)).toContain('tree');
    expect(problems[1]).toMatchObject({
      kind: 'pre_channel_migrated',
      warnings: [{ kind: 'skipped_entries', count: 2 }],
    });
    // The problem report is counts only: a label is for the migration's own report.
    expect(JSON.stringify(problems)).not.toContain('output_continuation');
  });

  it('goes on from the migrated set: a new main agent past a1, the tree never closed, order past the stamps', async () => {
    const { store, id, conversations } = await preChannelConversation({ prompts: 2 });

    await conversations.reopen(id);
    await conversations.get(id).harness.nodeChannels?.flush();

    const { sessions, mainSession } = conversations.get(id).harness;
    const migrated = await readChannel({ store, id, channel: 'a1' });
    const added = await readChannel({ store, id, channel: 'a2' });
    const tree = await readChannel({ store, id, channel: 'tree' });
    const usage = await readChannel({ store, id, channel: 'usage' });
    const orders = (entries: typeof migrated) =>
      entries.map((entry) => (typeof entry.order === 'number' ? entry.order : -1));

    expect(sessions.nodeIdOf(mainSession.id)).toBe('a2');
    expect(Math.min(...orders(added))).toBeGreaterThan(Math.max(...orders(migrated)));
    expect(tree.some((entry) => entry.type === 'closed')).toBe(false);
    expect(tree.filter((entry) => entry.type === 'node_opened')).toHaveLength(2);
    expect(tree.filter((entry) => entry.type === 'node_opened').at(-1)).toMatchObject({
      node: { id: 'a2' },
    });
    expect(usage[0]).toMatchObject({ type: 'opened', earlierUncounted: true });

    // The reopen's agent works, and the next reopen of the migrated conversation migrates nothing.
    await collect((await conversations.send({ id, prompt: { text: 'again' } })).events);
    await conversations.close(id);
    await conversations.reopen(id);

    expect(conversations.get(id).harness.sessions.nodeIdOf(mainSession.id)).not.toBe('a1');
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
    const empty = new PreChannelStore();
    const stored = (await store.list()).find((each) => each.id === id);
    const problems: string[] = [];

    if (!stored) throw new Error('missing');

    await empty.writeIndex(stored);

    const next = scriptedConversations({
      store: empty,
      replies: [],
      onStoredChannelsProblem: ({ kind }) => problems.push(kind),
    });

    expect(await next.conversations.reopen(id)).toBe(id);
    expect(empty.creates).toBe(0);
    expect(empty.historyReads).toBe(0);
    expect(problems).toEqual([]);
  });

  it('adds only the new main agent to the tree: no restart notice, no repair of the migrated nodes', async () => {
    const { store, id, conversations } = await preChannelConversation();

    await conversations.reopen(id);

    const types = (await readChannel({ store, id, channel: 'tree' })).map(({ type }) => type);

    expect(types).not.toContain('server_restarted');
    // The migrated agent was closed by the migration itself; the reopen closed nothing more.
    expect(types.filter((type) => type === 'node_closed')).toHaveLength(1);
    expect(types.filter((type) => type === 'node_opened')).toHaveLength(2);
  });

  it('does not tell a report that throws after the set was created as a failure', async () => {
    const { store, id, conversations, problems } = await preChannelConversation();

    reportsThrow();

    expect(await conversations.reopen(id)).toBe(id);
    expect(await store.channels(id)).toContain('a1');
    expect(problems.map(({ kind }) => kind)).toEqual([
      'pre_channel_started',
      'pre_channel_migrated',
    ]);
    expect(await announcedFailures({ conversations, id })).toEqual([]);
    expect(JSON.stringify(problems)).not.toContain('secret-folder');
  });

  it('migrates once when two reopens of one conversation arrive together', async () => {
    const { store, id, conversations, problems } = await preChannelConversation();

    await Promise.all([conversations.reopen(id), conversations.reopen(id)]);

    expect(store.creates).toBe(1);
    expect(problems.filter(({ kind }) => kind === 'pre_channel_migrated')).toHaveLength(1);
  });
});

describe('when the migration of a conversation stored before the channel layout fails', () => {
  it.each([
    {
      name: 'the builders refuse it',
      refusal: new PreChannelError({
        reason: 'channel_mismatch',
        cause: new Error(`cannot read ${PRIVATE}`),
      }),
      reason: 'channel_mismatch',
    },
    {
      name: 'the store is full',
      refusal: new StoreError({ reason: 'quota', message: `disk full at ${PRIVATE}` }),
      reason: 'quota',
    },
    {
      name: 'something else throws',
      refusal: new TypeError(`broken ${PRIVATE}`),
      reason: 'unexpected',
    },
  ])(
    'reopens it as it was when $name, and says so with a reason and counts, not what it holds',
    async (found) => {
      const { store, id, conversations, problems } = await preChannelConversation();

      store.refuse = found.refusal;

      expect(await conversations.reopen(id)).toBe(id);
      await conversations.get(id).harness.nodeChannels?.flush();
      // Only the reopen's own channels: no earlier life, so no migrated prompt text.
      expect(await readChannel({ store, id, channel: 'a1' })).not.toContainEqual(
        expect.objectContaining({ text: 'ask 0' }),
      );
      expect(
        (await readChannel({ store, id, channel: 'tree' })).filter(
          (entry) => entry.type === 'node_opened',
        ),
      ).toHaveLength(1);
      expect(conversations.messages(id).map(({ role }) => role)).toEqual(['user', 'assistant']);

      const heard = await announcedFailures({ conversations, id });

      expect(problems.map(({ kind }) => kind)).toEqual([
        'pre_channel_started',
        'pre_channel_failed',
      ]);
      // The set was refused before its channels were read, which the report counts.
      expect(problems[1]).toMatchObject({
        reason: found.reason,
        problems: [{ kind: 'incomplete', count: 2 }],
      });
      expect(heard).toEqual([
        `The conversation was stored before the channel layout and could not be migrated (${found.reason}), so it is served as it was, without its transcript, and it is not tried again unless its channels folder is removed`,
      ]);

      expect(JSON.stringify(problems) + heard.join()).not.toContain('secret-folder');
      expect(JSON.stringify(problems) + heard.join()).not.toContain('ask 0');
    },
  );

  it('is not tried again once the reopen wrote channels of its own: the conversation has channels then', async () => {
    const { store, id, conversations, problems } = await preChannelConversation();

    store.refuse = new StoreError({ reason: 'quota', message: 'full' });
    await conversations.reopen(id);
    await conversations.close(id);
    store.refuse = undefined;
    await conversations.reopen(id);

    expect(store.creates).toBe(1);
    expect(problems.map(({ kind }) => kind)).toEqual(['pre_channel_started', 'pre_channel_failed']);
  });

  it('still reopens it, with no counts, when the report throws while the failure is told', async () => {
    const { store, id, conversations, problems } = await preChannelConversation();

    reportsThrow();
    store.refuse = new StoreError({ reason: 'quota', message: 'full' });

    expect(await conversations.reopen(id)).toBe(id);
    expect(problems[1]).toMatchObject({
      kind: 'pre_channel_failed',
      reason: 'quota',
      problems: [],
    });
    expect(JSON.stringify(problems)).not.toContain('secret-folder');
  });

  it('tells nothing a conversation holds, whatever it says', async () => {
    const { store, id, conversations, problems } = await preChannelConversation();

    store.refuse = new PreChannelError({ reason: 'incomplete' });
    await conversations.reopen(id);

    const told = JSON.stringify(problems);

    expect(told).toContain('incomplete');
    expect(told).not.toContain('ask 0');
  });
});
