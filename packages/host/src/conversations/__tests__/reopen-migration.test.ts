import { describe, expect, it } from 'vitest';
import { StoreError } from '@sheavly/core/errors/store.errors';
import type { ChannelMigrations, ChannelStat } from '@sheavly/core/store/store.types';
import { ITEM_CHANNEL_FORMAT } from '@sheavly/protocol/channel/channel.constants';
import { isConversationChannel } from '@sheavly/protocol/channel/channel.utils';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { withMigrations, withReplace } from '@sheavly/runtime/testing/flaky-migration.fake';
import { readChannel } from '@sheavly/runtime/testing/stored-channels.fake';
import { collect } from '@sheavly/testing/fetch/fake-fetch.fake';
import { MAX_PROBLEM_CHANNELS } from '../conversations.constants.js';
import type { StoredChannelsProblem } from '../conversations.types.js';
import { announcedFailures } from '../../testing/announced-failures.fake.js';
import { say, scriptedConversations } from '../../testing/conversations.fake.js';
import { EarlierFormStore } from '../../testing/earlier-form-store.fake.js';
import { ranOnePrompt } from '../../testing/stored-conversation.fake.js';

/** What a stored channel's migration is refused with: its message holds text that must not reach a client. */
const REFUSAL = new StoreError({
  reason: 'failed',
  message: 'disk gone at /private/secret-folder',
});

/** A refusal no retry changes: a new log that breaks the append rule. */
const INVALID_LOG = new StoreError({ reason: 'invalid', message: 'a log with a gap' });

/** A refusal that can pass: a disk that was full. */
const FULL_DISK = new StoreError({
  reason: 'quota',
  message: 'disk full at /private/secret-folder',
});

/** A store whose replacement of the channels is refused, when `refuse` is set. */
class RefusingStore extends EarlierFormStore {
  refuse: Error | undefined;
  /** Set for a store whose channels read as unchanged, as when nothing is written to them. */
  frozenStats: ChannelStat[] | undefined;

  override migrateChannels(id: ConversationId): ChannelMigrations {
    const real = super.migrateChannels(id);
    const refusing = withReplace({
      real,
      replace: async (channels) => {
        if (this.refuse) throw this.refuse;

        await real.replace({ channels });
      },
    });

    return withMigrations({
      real: refusing,
      changed: { statChannels: async () => this.frozenStats ?? real.statChannels() },
    });
  }
}

/** A conversation the release before items ran and left open, and a host of this release on its store. */
async function stoppedEarlierConversation(
  onStoredChannelsProblem?: (problem: StoredChannelsProblem) => void,
) {
  const store = new RefusingStore();
  const { id } = await ranOnePrompt(store);

  store.earlier = false;

  const next = scriptedConversations({
    store,
    replies: [say('two')],
    ...(onStoredChannelsProblem && { onStoredChannelsProblem }),
  });
  const [old = ''] = (await store.channels(id)).filter((name) => !isConversationChannel(name));

  return { store, id, old, conversations: next.conversations };
}

/**
 * An earlier-form conversation whose migration is refused with `refusal`, and whose channels the
 * store reports as unchanged: the open writes them itself (the repair closes the lost node, a close
 * ends it), so this is what a conversation nothing writes to would look like, and a failure that
 * was kept is skipped. `problems` collects what the app is told.
 */
async function refusedOnUnchangedChannels(refusal: Error) {
  const problems: StoredChannelsProblem[] = [];
  const world = await stoppedEarlierConversation((problem) => problems.push(problem));

  world.store.frozenStats = [{ channel: 'old-1', size: 10, mtimeMs: 1 }];
  world.store.refuse = refusal;

  return { ...world, problems };
}

/** A conversation the release before items left open, with `problems` collecting what the app is told. */
async function withProblemsCollected() {
  const problems: StoredChannelsProblem[] = [];
  const world = await stoppedEarlierConversation((problem) => problems.push(problem));

  return { ...world, problems };
}

/** The ids a problem lists, sorted: none for a kind of problem that names no channel. */
function listedChannels(problem: StoredChannelsProblem | undefined): string[] {
  return problem && 'channels' in problem ? problem.channels.toSorted() : [];
}

/**
 * Stores an agent channel the transform cannot read (a numbered channel's node with a byte cursor),
 * naming `spawnedAt` as its parent's position when given.
 */
async function putUnreadableAgent(params: {
  store: RefusingStore;
  id: ConversationId;
  channel: string;
  spawnedAt?: { channel: string; cursor: string };
}) {
  const { store, id, channel, spawnedAt } = params;
  const log = store.channel({ id, channel });

  await log.append({
    channel,
    cursor: 'b0',
    at: 1,
    type: 'opened',
    node: { id: channel, kind: 'agent' },
    ...(spawnedAt && { spawnedAt }),
  });
  await log.append({ channel, cursor: 'b0', at: 2, type: 'closed' });
}

describe('reopening a conversation stored in the earlier form', () => {
  it('moves its agent channels to the item form before the repair, once', async () => {
    const { store, id, old, conversations } = await stoppedEarlierConversation();

    await conversations.reopen(id);

    const migrated = await readChannel({ store, id, channel: old });

    expect(migrated[0]).toMatchObject({ type: 'opened', format: ITEM_CHANNEL_FORMAT });
    expect(migrated.find((entry) => entry.type === 'item')).toMatchObject({
      item: { kind: 'message', text: 'one' },
    });
    // The repair came after: it left the main agent's channel open, in the item form, for the
    // conversation to go on in.
    expect(migrated.map((entry) => entry.type)).not.toContain('closed');
    expect(await store.migrateChannels(id).originals()).toEqual([old]);
    expect(await announcedFailures({ conversations, id })).toEqual([]);

    // Closed and opened again: there is nothing left to move, and nothing changes.
    await conversations.close(id);

    const settled = await readChannel({ store, id, channel: old });

    await conversations.reopen(id);

    expect(await readChannel({ store, id, channel: old })).toEqual(settled);
    expect(await store.migrateChannels(id).originals()).toEqual([old]);
    expect(await announcedFailures({ conversations, id })).toEqual([]);
  });

  it('reopens when the migration fails, serves the channel as it was, and says so once without the store’s text', async () => {
    const { store, id, old, conversations } = await stoppedEarlierConversation();

    store.refuse = REFUSAL;

    expect(await conversations.reopen(id)).toBe(id);

    const heard = await announcedFailures({ conversations, id });
    const earlier = await readChannel({ store, id, channel: old });

    expect(heard).toEqual([
      'The stored node channels could not be moved to the item form (failed), so they are read as they were; the next open tries again',
    ]);
    expect(heard.join()).not.toContain('secret-folder');
    expect(earlier[0]).not.toHaveProperty('format');
    expect(await store.migrateChannels(id).originals()).toEqual([]);

    // The conversation goes on, and the next open, with the disk mended, does the migration.
    await collect((await conversations.send({ id, prompt: { text: 'again' } })).events);
    await conversations.close(id);

    store.refuse = undefined;
    await conversations.reopen(id);

    expect(await readChannel({ store, id, channel: old })).toSatisfy(
      (entries: Awaited<ReturnType<typeof readChannel>>) =>
        entries[0]?.format === ITEM_CHANNEL_FORMAT,
    );
    expect(await store.migrateChannels(id).originals()).toEqual([old]);
  });

  it('reopens when the migration throws an error that is not a StoreError, and announces a fixed sentence once', async () => {
    const { store, id, old, conversations } = await stoppedEarlierConversation();

    store.refuse = new TypeError('cannot read /private/secret-folder of undefined');

    expect(await conversations.reopen(id)).toBe(id);

    const heard = await announcedFailures({ conversations, id });

    expect(heard).toEqual([
      'The stored channels could not be migrated, so the conversation is served in the earlier form; it is tried again when a channel changes',
    ]);
    expect(heard.join()).not.toContain('secret-folder');
    expect(heard.join()).not.toContain('undefined');
    expect((await readChannel({ store, id, channel: old }))[0]).not.toHaveProperty('format');
  });

  it('says once, with a count, that channels could not be read and were left as they were', async () => {
    const { store, id, conversations } = await stoppedEarlierConversation();

    await putUnreadableAgent({ store, id, channel: 'broken-1' });
    await putUnreadableAgent({ store, id, channel: 'broken-2' });
    await conversations.reopen(id);

    expect(await announcedFailures({ conversations, id })).toEqual([
      '2 stored node channels could not be read, so they were left in the earlier form',
    ]);
    expect((await readChannel({ store, id, channel: 'broken-1' }))[0]).not.toHaveProperty('format');
  });

  it('opens, and announces the channels of a tree with an unreadable one, not a failed migration', async () => {
    const { problems, store, id, old, conversations } = await withProblemsCollected();

    // The channel of the main agent is the parent of one that cannot be read.
    await putUnreadableAgent({
      store,
      id,
      channel: 'broken-1',
      spawnedAt: { channel: old, cursor: 's0' },
    });

    expect(await conversations.reopen(id)).toBe(id);
    expect(await announcedFailures({ conversations, id })).toEqual([
      '2 stored node channels could not be read, so they were left in the earlier form',
    ]);
    expect(problems).toMatchObject([{ id, kind: 'unreadable', count: 2 }]);
    expect(listedChannels(problems[0])).toEqual([old, 'broken-1'].toSorted());
    expect(await store.migrateChannels(id).originals()).toHaveLength(0);
    expect(await readChannel({ store, id, channel: old })).toSatisfy(
      (entries: Awaited<ReturnType<typeof readChannel>>) => entries[0]?.format === undefined,
    );
  });

  it('is not done by listing the stored conversations: only a reopen does it', async () => {
    const { store, id, old, conversations } = await stoppedEarlierConversation();

    expect(await conversations.listStored()).toHaveLength(1);

    expect((await readChannel({ store, id, channel: old }))[0]).not.toHaveProperty('format');
    expect(await store.migrateChannels(id).originals()).toEqual([]);
  });
});

describe('what a reopen tells the app about the stored channels', () => {
  it('names a failed migration by the store’s reason or the error’s name, never by its message', async () => {
    const problems: StoredChannelsProblem[] = [];
    const { store, id, conversations } = await stoppedEarlierConversation((problem) =>
      problems.push(problem),
    );

    store.refuse = REFUSAL;
    await conversations.reopen(id);
    await conversations.close(id);
    store.refuse = new TypeError('cannot read /private/secret-folder of undefined');
    await conversations.reopen(id);

    expect(problems).toEqual([
      { id, kind: 'migration_failed', error: 'failed', recorded: false },
      { id, kind: 'migration_failed', error: 'TypeError', recorded: true },
    ]);
    expect(JSON.stringify(problems)).not.toContain('secret-folder');
  });

  it('lists the unreadable channels by id with their count, and is silent about them on the next open', async () => {
    const problems: StoredChannelsProblem[] = [];
    const { store, id, conversations } = await stoppedEarlierConversation((problem) =>
      problems.push(problem),
    );

    await putUnreadableAgent({ store, id, channel: 'broken-1' });
    await putUnreadableAgent({ store, id, channel: 'broken-2' });
    await conversations.reopen(id);

    const first = await announcedFailures({ conversations, id });

    expect(problems).toMatchObject([{ id, kind: 'unreadable', count: 2 }]);
    expect(listedChannels(problems[0])).toEqual(['broken-1', 'broken-2']);
    expect(first).toHaveLength(1);

    await conversations.close(id);
    problems.length = 0;
    await conversations.reopen(id);

    // Told once: what was found again without being read is logged, and the stream says nothing.
    expect(problems).toMatchObject([{ id, kind: 'skipped_known_unreadable', count: 2 }]);
    expect(listedChannels(problems[0])).toEqual(['broken-1', 'broken-2']);
    expect(await announcedFailures({ conversations, id })).toEqual(first);
  });

  it('names at most a fixed number of channels, and counts them all', async () => {
    const problems: StoredChannelsProblem[] = [];
    const { store, id, conversations } = await stoppedEarlierConversation((problem) =>
      problems.push(problem),
    );
    const names = Array.from(
      { length: MAX_PROBLEM_CHANNELS + 3 },
      (_unused, n) => `broken-${String(n)}`,
    );

    for (const channel of names) await putUnreadableAgent({ store, id, channel });

    await conversations.reopen(id);

    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ kind: 'unreadable', count: names.length });
    expect(listedChannels(problems[0])).toHaveLength(MAX_PROBLEM_CHANNELS);
  });

  it('does not try a failed migration again while no channel changed, and says so without announcing it', async () => {
    const { problems, store, id, conversations } = await refusedOnUnchangedChannels(INVALID_LOG);

    await conversations.reopen(id);

    const told = (await announcedFailures({ conversations, id })).length;

    await conversations.close(id);
    await conversations.reopen(id);

    expect(problems.map(({ kind }) => kind)).toEqual(['migration_failed', 'migration_skipped']);
    expect(await announcedFailures({ conversations, id })).toHaveLength(told);

    // A channel that changed is tried again, and a failure that is not skipped is announced.
    await conversations.close(id);
    store.frozenStats = [{ channel: 'old-1', size: 11, mtimeMs: 2 }];
    await conversations.reopen(id);

    expect(problems.map(({ kind }) => kind)).toEqual([
      'migration_failed',
      'migration_skipped',
      'migration_failed',
    ]);
    expect(await announcedFailures({ conversations, id })).toHaveLength(told + 1);
  });

  it('does not record a quota failure: the next open tries again and migrates once the cause is gone', async () => {
    const { problems, store, id, old, conversations } = await refusedOnUnchangedChannels(FULL_DISK);

    await conversations.reopen(id);

    expect(await announcedFailures({ conversations, id })).toEqual([
      'The stored node channels could not be moved to the item form (quota), so they are read as they were; the next open tries again',
    ]);
    expect(await store.migrateChannels(id).unreadable()).toBeUndefined();

    await conversations.close(id);
    store.refuse = undefined;
    await conversations.reopen(id);

    expect(problems).toEqual([{ id, kind: 'migration_failed', error: 'quota', recorded: false }]);
    expect((await readChannel({ store, id, channel: old }))[0]).toMatchObject({
      format: ITEM_CHANNEL_FORMAT,
    });
    expect(await store.migrateChannels(id).originals()).toEqual([old]);
  });

  it.each([
    { name: 'an invalid log', refusal: INVALID_LOG, error: 'invalid' },
    { name: 'an unexpected error, a bug', refusal: new TypeError('broken'), error: 'TypeError' },
  ])(
    'records $name: the next open with the channels unchanged does not try again',
    async (found) => {
      const { problems, store, id, old, conversations } = await refusedOnUnchangedChannels(
        found.refusal,
      );

      await conversations.reopen(id);

      expect((await announcedFailures({ conversations, id })).join()).toContain(
        'it is tried again when a channel changes',
      );

      await conversations.close(id);
      // Not refused any more, and still not tried: only a change of a channel would.
      store.refuse = undefined;
      await conversations.reopen(id);

      expect(problems).toMatchObject([
        { kind: 'migration_failed', error: found.error, recorded: true },
        { kind: 'migration_skipped' },
      ]);
      expect((await store.migrateChannels(id).unreadable())?.failure?.reason).toBe(found.error);
      expect((await readChannel({ store, id, channel: old }))[0]).not.toHaveProperty('format');
    },
  );

  it('does not stop the reopen when the callback throws something that is no error', async () => {
    const { store, id, old, conversations } = await stoppedEarlierConversation(() => {
      // A value that is no error, as a callback of another library may throw.
      const thrown: unknown = 'the logger is down';

      throw thrown;
    });

    store.refuse = FULL_DISK;

    expect(await conversations.reopen(id)).toBe(id);
    expect((await readChannel({ store, id, channel: old }))[0]).not.toHaveProperty('format');
    expect(await announcedFailures({ conversations, id })).toHaveLength(1);
  });

  it('does not stop the reopen when the callback throws', async () => {
    const { store, id, old, conversations } = await stoppedEarlierConversation(() => {
      throw new TypeError('the logger is down');
    });

    await putUnreadableAgent({ store, id, channel: 'broken-1' });

    expect(await conversations.reopen(id)).toBe(id);
    expect((await readChannel({ store, id, channel: old }))[0]).toMatchObject({
      format: ITEM_CHANNEL_FORMAT,
    });
    expect(await announcedFailures({ conversations, id })).toHaveLength(1);
  });
});
