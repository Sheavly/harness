import { describe, expect, it } from 'vitest';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { scriptedConversations } from '../../testing/conversations.fake.js';
import { drain, watch } from '../../testing/stored-race.fake.js';
import { PreChannelStore, preChannelConversation } from '../../testing/pre-channel-store.fake.js';

// A bulk migration asks for thousands of conversations one at a time and polls each: none of those
// calls may read the index of any other conversation.

const UNKNOWN = conversationIdSchema.parse('00000000-0000-4000-8000-000000000000');

describe('migrating and asking how far it is, in a store of many conversations', () => {
  it('lists nothing for a conversation that needs its channels, then one that has them', async () => {
    const { store, id, conversations } = await preChannelConversation();

    store.listings = 0;

    expect(await conversations.migrateStored(id)).toEqual({ outcome: 'migrated' });
    expect(await conversations.migrateStored(id)).toEqual({ outcome: 'has_channels' });
    expect(store.listings).toBe(0);
  });

  it('lists nothing for a conversation with nothing to migrate, or for one that is not there', async () => {
    const { store, id } = await preChannelConversation();
    const empty = new PreChannelStore();
    const stored = await store.get(id);

    if (!stored) throw new Error('missing');

    await empty.writeIndex(stored);

    const { conversations } = scriptedConversations({ store: empty, replies: [] });

    expect(await conversations.migrateStored(id)).toEqual({ outcome: 'nothing_to_migrate' });
    await expect(conversations.migrateStored(UNKNOWN)).rejects.toMatchObject({
      reason: 'not_found',
    });
    expect(empty.listings).toBe(0);
  });

  it('lists nothing when asked how far an idle conversation is, nor for an unknown one, nor while it runs', async () => {
    const { store, id, conversations } = await preChannelConversation();
    const gate = Promise.withResolvers<undefined>();

    store.listings = 0;
    store.afterChannel = async () => gate.promise;

    expect(await conversations.migrationProgress(id)).toEqual({ state: 'idle' });
    await expect(conversations.migrationProgress(UNKNOWN)).rejects.toMatchObject({
      reason: 'not_found',
    });

    const migrating = conversations.migrateStored(id);

    await drain();
    expect(await conversations.migrationProgress(id)).toMatchObject({ state: 'running' });
    gate.resolve(undefined);
    await migrating;
    expect(await conversations.migrationProgress(id)).toEqual({ state: 'idle' });
    expect(store.listings).toBe(0);
  });
});

describe('a delete that comes while a migration is writing', () => {
  it('waits for the migration to finish its channels, then removes everything, with no error', async () => {
    const { store, id, conversations } = await preChannelConversation({ prompts: 2 });
    const reached = Promise.withResolvers<undefined>();
    const gate = Promise.withResolvers<undefined>();

    store.afterChannel = async (written) => {
      if (written !== 1) return;

      reached.resolve(undefined);
      await gate.promise;
    };

    const migrating = conversations.migrateStored(id);

    await reached.promise;

    const deleting = watch(conversations.deleteStored(id));

    await drain();

    expect(deleting.outcome()).toBe('pending');
    expect(await store.get(id)).toBeDefined();

    gate.resolve(undefined);

    expect(await migrating).toEqual({ outcome: 'migrated' });
    await drain();

    expect(deleting.outcome()).toBe('resolved');
    expect(store.creates).toBe(1);
    expect(await store.get(id)).toBeUndefined();
    expect(await store.channels(id)).toEqual([]);
    expect(
      await conversations.migrationProgress(id).catch((caughtError: unknown) => caughtError),
    ).toMatchObject({ reason: 'not_found' });
  });
});
