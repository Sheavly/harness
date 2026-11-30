import { describe, expect, it } from 'vitest';
import { StoreError } from '@sheavly/core/errors/store.errors';
import type { ChannelMigrations, ConversationStore } from '@sheavly/core/store/store.types';
import { withBrokenChannel } from '../../testing/damaged-channels.fake.js';
import {
  countingStore,
  cutShortStore,
  refusingStore,
  withMigrations,
} from '../../testing/flaky-migration.fake.js';
import { conversationId } from '../../testing/stored-conversation.fake.js';
import { AgentChannelMigration } from '../agent-channel-migration.service.js';
import { UNREADABLE_RECORD_REVISION } from '../migration.constants.js';

const id = conversationId;

type MigrationStore = Pick<ConversationStore, 'channel' | 'channels' | 'migrateChannels'>;

const run = async (store: MigrationStore) => new AgentChannelMigration({ store, id }).run();

/** Makes the record kept for the conversation say it was written under `revision`. */
async function restamp(params: { store: MigrationStore; revision: number }) {
  const migrations = params.store.migrateChannels(id);
  const kept = await migrations.unreadable();

  expect(kept).toBeDefined();

  if (kept) await migrations.noteUnreadable({ ...kept, revision: params.revision });
}

describe('a record of another revision of the migration', () => {
  const other = UNREADABLE_RECORD_REVISION + 1;

  it('is ignored: the channel is read again and the record is rewritten with the current revision', async () => {
    const world = await withBrokenChannel();

    await run(world.store);
    expect((await world.store.migrateChannels(id).unreadable())?.revision).toBe(
      UNREADABLE_RECORD_REVISION,
    );

    await restamp({ store: world.store, revision: other });

    const counted = countingStore({ store: world.store });
    const result = await run(counted);

    expect(counted.counts.reads['broken-1']).toBe(2);
    expect(result).toMatchObject({
      skipped: [],
      unreadable: [{ channel: 'broken-1', reason: 'not_numbered' }, expect.anything()],
    });
    expect((await world.store.migrateChannels(id).unreadable())?.revision).toBe(
      UNREADABLE_RECORD_REVISION,
    );
  });

  it('of the current revision still skips the channel', async () => {
    const world = await withBrokenChannel();

    await run(world.store);

    const counted = countingStore({ store: world.store });

    expect((await run(counted)).skipped).toEqual(['broken-1']);
    expect(counted.counts.reads['broken-1']).toBe(1);
  });

  it('holds a failure that is tried again, since the failure may be one a fix cured', async () => {
    const world = await withBrokenChannel();
    const refused = refusingStore({
      store: world.store,
      error: new StoreError({ reason: 'invalid', message: 'A new log is not valid' }),
    });

    await expect(run(refused)).rejects.toMatchObject({ reason: 'invalid' });
    await new AgentChannelMigration({ store: refused, id }).keepFailure('invalid');
    expect((await run(world.store)).skippedAfterFailure).toBe(true);

    await restamp({ store: world.store, revision: other });

    const retried = await run(world.store);

    expect(retried.skippedAfterFailure).toBe(false);
    expect(retried.migrated).not.toEqual([]);
  });
});

describe('the final clear of the record after a redo that succeeded', () => {
  /** `migrations` with `method` rejecting with a TypeError the first time it is called. */
  function failingOnce(params: {
    migrations: ChannelMigrations;
    method: 'unreadable' | 'noteUnreadable';
  }): ChannelMigrations {
    const { migrations, method } = params;
    let failed = false;
    const changed =
      method === 'unreadable'
        ? {
            unreadable: () => {
              if (failed) return migrations.unreadable();

              failed = true;

              return Promise.reject(new TypeError('The record cannot be used'));
            },
          }
        : {
            noteUnreadable: (record: Parameters<ChannelMigrations['noteUnreadable']>[0]) => {
              if (failed) return migrations.noteUnreadable(record);

              failed = true;

              return Promise.reject(new TypeError('The record cannot be removed'));
            },
          };

    return withMigrations({ real: migrations, changed });
  }

  it.each(['unreadable', 'noteUnreadable'] as const)(
    'does not fail the run when %s throws an error: the migrated result is returned',
    async (method) => {
      const world = await withBrokenChannel();
      const cut = cutShortStore({ store: world.store });

      // Cut short, so the next run is a redo, with the record the first one kept.
      await expect(run(cut)).rejects.toMatchObject({ reason: 'failed' });

      const store: MigrationStore = {
        channel: (each) => cut.channel(each),
        channels: (conversation) => cut.channels(conversation),
        migrateChannels: (conversation) =>
          failingOnce({ migrations: cut.migrateChannels(conversation), method }),
      };

      const redone = await run(store);

      expect(redone).toMatchObject({ redone: true, skippedAfterFailure: false });
      expect(redone.migrated).not.toEqual([]);
      expect(await cut.migrateChannels(id).pending()).toEqual([]);
    },
  );
});
