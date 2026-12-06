import { describe, expect, it } from 'vitest';
import { StoreError } from '@sheavly/core/errors/store.errors';
import type { ConversationStore } from '@sheavly/core/store/store.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import type { MigrationStatus } from '@sheavly/protocol/store/store.types';
import { PreChannelError } from '@sheavly/runtime/errors/pre-channel.errors';
import { readChannel } from '@sheavly/runtime/testing/stored-channels.fake';
import { scriptedConversations } from '../../testing/conversations.fake.js';
import { drain, watch } from '../../testing/stored-race.fake.js';
import { PreChannelStore, preChannelConversation } from '../../testing/pre-channel-store.fake.js';

const PRIVATE = '/private/secret-folder';

/** Everything a migration must leave alone, as text: the index, the stream and the history. */
async function originalsOf(params: { store: ConversationStore; id: ConversationId }) {
  const { store, id } = params;
  const stream: unknown[] = [];
  const history: unknown[] = [];

  for await (const entry of store.legacyStream(id).read()) stream.push(entry);

  for await (const record of store.history({ id }).read()) history.push(record);

  return JSON.stringify({ index: await store.list(), stream, history });
}

describe('migrating a stored conversation', () => {
  it('gives it its channels and changes nothing else: no live conversation, no history, the same index', async () => {
    const { store, id, conversations, problems } = await preChannelConversation({ prompts: 2 });
    const before = await originalsOf({ store, id });

    expect(await conversations.migrateStored(id)).toEqual({ outcome: 'migrated' });

    expect(await store.channels(id)).toEqual(expect.arrayContaining(['tree', 'a1']));
    expect(await readChannel({ store, id, channel: 'a1' })).toContainEqual(
      expect.objectContaining({ text: 'ask 0' }),
    );
    expect(await originalsOf({ store, id })).toBe(before);
    expect(conversations.list()).toEqual([]);
    expect(() => conversations.get(id)).toThrow(/No conversation/);
    expect(problems.map(({ kind }) => kind)).toEqual([
      'pre_channel_started',
      'pre_channel_migrated',
    ]);
  });

  it('answers has_channels for one that has them, and a reopen then migrates nothing', async () => {
    const { store, id, conversations } = await preChannelConversation();

    await conversations.migrateStored(id);

    expect(await conversations.migrateStored(id)).toEqual({ outcome: 'has_channels' });

    await conversations.reopen(id);

    expect(store.creates).toBe(1);
  });

  it('answers nothing_to_migrate for a conversation with no stream entry, and not_found for an unknown one', async () => {
    const { store, id, conversations } = await preChannelConversation();
    const empty = new PreChannelStore();
    const stored = (await store.list()).find((each) => each.id === id);

    if (!stored) throw new Error('missing');

    await empty.writeIndex(stored);

    const next = scriptedConversations({ store: empty, replies: [] });
    const unknown = conversationIdSchema.parse('00000000-0000-4000-8000-000000000000');

    expect(await next.conversations.migrateStored(id)).toEqual({ outcome: 'nothing_to_migrate' });
    expect(empty.creates).toBe(0);
    await expect(conversations.migrateStored(unknown)).rejects.toMatchObject({
      reason: 'not_found',
    });
    await expect(conversations.migrationProgress(unknown)).rejects.toMatchObject({
      reason: 'not_found',
    });
  });

  it.each([
    {
      name: 'the builders refuse it',
      refusal: new PreChannelError({ reason: 'incomplete' }),
      reason: 'incomplete',
    },
    {
      name: 'the store is full',
      refusal: new StoreError({ reason: 'quota', message: PRIVATE }),
      reason: 'quota',
    },
    { name: 'something else throws', refusal: new TypeError(PRIVATE), reason: 'unexpected' },
  ])(
    'answers failed with a closed reason when $name, leaves no channels and is retried',
    async (found) => {
      const { store, id, conversations, problems } = await preChannelConversation();
      const before = await originalsOf({ store, id });

      store.refuse = found.refusal;

      expect(await conversations.migrateStored(id)).toEqual({
        outcome: 'failed',
        reason: found.reason,
      });
      expect(await store.channels(id)).toEqual([]);
      expect(await originalsOf({ store, id })).toBe(before);
      expect(problems.map(({ kind }) => kind)).toEqual([
        'pre_channel_started',
        'pre_channel_failed',
      ]);
      expect(JSON.stringify(problems)).not.toContain('secret-folder');
      expect(JSON.stringify(problems)).not.toContain('ask 0');

      store.refuse = undefined;

      expect(await conversations.migrateStored(id)).toEqual({ outcome: 'migrated' });
      expect(await store.channels(id)).toContain('a1');
    },
  );

  it('is refused for a live conversation and for one being reopened', async () => {
    const { id, conversations } = await preChannelConversation();
    const reopening = conversations.reopen(id);

    await expect(conversations.migrateStored(id)).rejects.toMatchObject({
      reason: 'conversation_live',
    });
    await reopening;
    await expect(conversations.migrateStored(id)).rejects.toMatchObject({
      reason: 'conversation_live',
    });
  });
});

describe('migrating a stored conversation while others work on it', () => {
  it('runs the builders once for two calls at once, and both get the same answer', async () => {
    const { id, store, conversations } = await preChannelConversation();
    const answers = await Promise.all([
      conversations.migrateStored(id),
      conversations.migrateStored(id),
    ]);

    expect(answers).toEqual([{ outcome: 'migrated' }, { outcome: 'migrated' }]);
    expect(store.creates).toBe(1);
    expect(store.historyReads).toBe(1);
  });

  it('makes a reopen that comes after wait for it, then find the channels and not migrate again', async () => {
    const { id, store, conversations, problems } = await preChannelConversation();
    const gate = Promise.withResolvers<undefined>();

    store.afterChannel = async () => gate.promise;

    const migrating = conversations.migrateStored(id);

    await drain();

    const reopening = watch(conversations.reopen(id));

    await drain();

    expect(reopening.outcome()).toBe('pending');

    gate.resolve(undefined);
    await migrating;
    await conversations.reopen(id);

    expect(store.creates).toBe(1);
    expect(problems.filter(({ kind }) => kind === 'pre_channel_migrated')).toHaveLength(1);
    expect(
      conversations.get(id).harness.sessions.nodeIdOf(conversations.get(id).harness.mainSession.id),
    ).toBe('a2');
  });

  it('makes a delete and a rename behind it wait, and both work afterwards', async () => {
    const { id, store, conversations } = await preChannelConversation();
    const gate = Promise.withResolvers<undefined>();

    store.afterChannel = async () => gate.promise;

    const migrating = conversations.migrateStored(id);

    await drain();

    const renaming = watch(conversations.renameStored({ id, title: 'Named' }));
    const deleting = watch(conversations.deleteStored(id));

    await drain();

    expect([renaming.outcome(), deleting.outcome()]).toEqual(['pending', 'pending']);

    gate.resolve(undefined);
    await migrating;
    await drain();

    expect([renaming.outcome(), deleting.outcome()]).toEqual(['resolved', 'resolved']);
    expect(await store.list()).toEqual([]);
  });

  it('waits for a close of the conversation that began before it', async () => {
    const { id, conversations } = await preChannelConversation();

    await conversations.reopen(id);

    const closing = conversations.close(id);

    expect(await conversations.migrateStored(id)).toEqual({ outcome: 'has_channels' });
    await closing;
  });
});

describe('the progress of a migration', () => {
  it('is idle before and after, planning with no total while it plans, then writing up to the channels', async () => {
    const { id, store, conversations } = await preChannelConversation({ prompts: 2 });
    const seen: Promise<MigrationStatus>[] = [];
    const written: MigrationStatus[] = [];

    expect(await conversations.migrationProgress(id)).toEqual({ state: 'idle' });
    store.onStreamRead = () => seen.push(conversations.migrationProgress(id));

    store.afterChannel = async () => {
      written.push(await conversations.migrationProgress(id));
    };

    await conversations.migrateStored(id);

    // Every opening of the stream: the check and the plan pass, then each agent's channel again.
    const opened = await Promise.all(seen);
    const planning = opened.filter(
      (status) => status.state === 'running' && status.phase === 'planning',
    );
    const total = (await store.channels(id)).length;

    expect(planning.length).toBeGreaterThan(1);
    expect(
      planning.every((status) => !('total' in status) && 'done' in status && status.done === 0),
    ).toBe(true);
    expect(opened.slice(0, planning.length)).toEqual(planning);
    expect(written).toHaveLength(total);
    expect(written.map((status) => (status.state === 'running' ? status.done : -1))).toEqual(
      Array.from({ length: total }, (_, index) => index + 1),
    );
    expect(
      written.every(
        (status) =>
          status.state === 'running' && status.phase === 'writing' && status.total === total,
      ),
    ).toBe(true);
    expect(await conversations.migrationProgress(id)).toEqual({ state: 'idle' });
  });

  it('is removed when the migration fails', async () => {
    const { id, store, conversations } = await preChannelConversation();

    store.refuse = new TypeError(PRIVATE);
    await conversations.migrateStored(id);

    expect(await conversations.migrationProgress(id)).toEqual({ state: 'idle' });
  });
});
