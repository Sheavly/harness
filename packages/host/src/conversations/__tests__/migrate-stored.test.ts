import { describe, expect, it } from 'vitest';
import { StoreError } from '@sheavly/core/errors/store.errors';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import type { MigrationStatus } from '@sheavly/protocol/store/store.types';
import { readChannel } from '@sheavly/runtime/testing/stored-channels.fake';
import { scriptedConversations } from '../../testing/conversations.fake.js';
import { drain, watch } from '../../testing/stored-race.fake.js';
import {
  indexOnlyCopyOf,
  preChannelConversation,
  type PreChannelStore,
} from '../../testing/pre-channel-store.fake.js';

const PRIVATE = '/private/secret-folder';

/** A conversation whose migration is held once its first channel is written, and the call that migrates it. */
async function heldMigration() {
  const world = await preChannelConversation();
  const gate = Promise.withResolvers<undefined>();

  world.store.afterChannel = async () => gate.promise;

  const migrating = world.conversations.migrateStored(world.id);

  await drain();

  return { ...world, migrating, release: () => gate.resolve(undefined) };
}

/** Everything a migration must leave alone, as text: the index, the stream and the history. */
async function originalsOf(params: { store: PreChannelStore; id: ConversationId }) {
  const { store, id } = params;
  const stream: unknown[] = [];
  const history: unknown[] = [];

  // A read of the history makes the conversation current, as in a store that runs the chain: this
  // one only looks, so the chain is off for the look.
  store.chainEnabled = false;

  try {
    for await (const entry of store.legacyStream(id).read()) stream.push(entry);

    for await (const record of store.history({ id }).read()) history.push(record);
  } finally {
    store.chainEnabled = true;
  }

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
    // The chain's own upgrade is the store's to tell; the host has nothing to say of it.
    expect(problems).toEqual([]);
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
    const empty = await indexOnlyCopyOf({ source: store, id });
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
      name: 'the store is full',
      refusal: new StoreError({ reason: 'quota', message: PRIVATE }),
      reason: 'quota',
    },
    { name: 'something else throws', refusal: new TypeError(PRIVATE), reason: 'unexpected' },
  ])(
    'answers failed with a closed reason when $name, changes nothing and is retried',
    async (found) => {
      const { store, id, conversations, problems } = await preChannelConversation();
      const before = await originalsOf({ store, id });

      store.onMakeCurrent = () => Promise.reject(found.refusal);

      expect(await conversations.migrateStored(id)).toEqual({
        outcome: 'failed',
        reason: found.reason,
      });
      expect(await originalsOf({ store, id })).toBe(before);
      expect(problems.map(({ kind }) => kind)).toEqual(['migration_failed']);
      expect(JSON.stringify(problems)).not.toContain('secret-folder');
      expect(JSON.stringify(problems)).not.toContain('ask 0');

      store.onMakeCurrent = undefined;

      expect(await conversations.migrateStored(id)).toEqual({ outcome: 'migrated' });
      expect(await store.channels(id)).toContain('a1');
    },
  );

  it('is refused, not answered failed, when a step of the chain fails, and is retried', async () => {
    const { store, id, conversations } = await preChannelConversation();

    store.refuse = new StoreError({ reason: 'quota', message: PRIVATE });

    await expect(conversations.migrateStored(id)).rejects.toMatchObject({
      name: 'ConversationsError',
      reason: 'storage_failed',
    });

    store.refuse = undefined;

    expect(await conversations.migrateStored(id)).toEqual({ outcome: 'migrated' });
  });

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
    const { id, store, conversations, migrating, release } = await heldMigration();
    const reopening = watch(conversations.reopen(id));

    await drain();

    expect(reopening.outcome()).toBe('pending');

    release();
    await migrating;
    await conversations.reopen(id);

    expect(store.creates).toBe(1);
    expect(
      conversations.get(id).harness.sessions.nodeIdOf(conversations.get(id).harness.mainSession.id),
    ).toBe('a2');
  });

  it('makes a delete and a rename behind it wait, and both work afterwards', async () => {
    const { id, store, conversations, migrating, release } = await heldMigration();
    const renaming = watch(conversations.renameStored({ id, title: 'Named' }));
    const deleting = watch(conversations.deleteStored(id));

    await drain();

    expect([renaming.outcome(), deleting.outcome()]).toEqual(['pending', 'pending']);

    release();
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
  it('is idle before and after, and planning with no total while the chain runs', async () => {
    const { id, store, conversations } = await preChannelConversation({ prompts: 2 });
    const seen: Promise<MigrationStatus>[] = [];

    expect(await conversations.migrationProgress(id)).toEqual({ state: 'idle' });

    store.onMakeCurrent = async () => {
      seen.push(conversations.migrationProgress(id));
    };

    await conversations.migrateStored(id);

    expect(await Promise.all(seen)).toEqual([{ state: 'running', phase: 'planning', done: 0 }]);
    expect(await conversations.migrationProgress(id)).toEqual({ state: 'idle' });
  });

  it('is removed when the migration fails', async () => {
    const { id, store, conversations } = await preChannelConversation();

    store.onMakeCurrent = () => Promise.reject(new TypeError(PRIVATE));
    await conversations.migrateStored(id);

    expect(await conversations.migrationProgress(id)).toEqual({ state: 'idle' });
  });
});
