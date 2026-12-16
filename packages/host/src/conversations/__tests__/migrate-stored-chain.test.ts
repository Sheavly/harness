import { describe, expect, it } from 'vitest';
import { ConversationFormatError } from '@sheavly/core/errors/format.errors';
import { StoreError } from '@sheavly/core/errors/store.errors';
import type { MadeCurrent } from '@sheavly/core/store/store.types';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { Conversations } from '../conversations.service.js';
import { FormatWatch } from '../format-watch.service.js';
import { scriptedConversations } from '../../testing/conversations.fake.js';
import {
  indexOnlyCopyOf,
  preChannelConversation,
  type PreChannelStore,
} from '../../testing/pre-channel-store.fake.js';

/** A host over `store` that is told of the chain's upgrades through `watch`, as an app tells it. */
function hostWatching(params: { store: PreChannelStore; watch: FormatWatch }) {
  return new Conversations({
    store: params.store,
    formatWatch: params.watch,
    create: () => Promise.reject(new Error('no conversation is started here')),
  });
}

/** A store that answers `makeCurrent` with `report`, as a chain that ran those steps would. */
function reporting(params: { store: PreChannelStore; report: MadeCurrent }) {
  const { store, report } = params;

  store.makeCurrent = async (id) => {
    store.madeCurrent.push({ id, streamReads: store.streamReads, creates: store.creates });

    return report;
  };
}

describe('migrating a stored conversation through the store', () => {
  it('asks the store to make the conversation current first, before anything is read or written', async () => {
    const { store, id, conversations } = await preChannelConversation();

    expect(await conversations.migrateStored(id)).toEqual({ outcome: 'migrated' });
    expect(store.madeCurrent).toEqual([{ id, streamReads: 0, creates: 0 }]);
  });

  it('asks once for each migration, and an unknown conversation is still not_found', async () => {
    const { store, id, conversations } = await preChannelConversation();
    const unknown = conversationIdSchema.parse('00000000-0000-4000-8000-0000000000ee');

    await conversations.migrateStored(id);
    await conversations.migrateStored(id);
    await expect(conversations.migrateStored(unknown)).rejects.toMatchObject({
      reason: 'not_found',
    });

    expect(store.madeCurrent.map((call) => call.id)).toEqual([id, id, unknown]);
  });

  it('writes nothing of its own: what the chain made is all there is', async () => {
    const { store, id, conversations } = await preChannelConversation({ prompts: 2 });

    expect(await conversations.migrateStored(id)).toEqual({ outcome: 'migrated' });
    // One set was created, by the chain.
    expect(store.creates).toBe(1);
    expect(await store.channels(id)).toContain('a1');
  });

  it('answers has_channels for a conversation the chain left as it was and that has channels', async () => {
    const { store, id, conversations } = await preChannelConversation();

    await store.makeCurrent(id);

    expect(await conversations.migrateStored(id)).toEqual({ outcome: 'has_channels' });
    expect(store.creates).toBe(1);
  });

  it('shows the chain’s progress as the migration’s, and none once it is done', async () => {
    const { store, id } = await preChannelConversation();
    const watch = new FormatWatch();
    const conversations = hostWatching({ store, watch });
    const seen: ReturnType<Conversations['migrationProgress']>[] = [];

    store.onMakeCurrent = async () => {
      watch.progress({ id, from: 0, done: 1, total: 4 });
      // A step after the channel layout is not the migration's progress.
      watch.progress({ id, from: 4, done: 9, total: 9 });
      seen.push(conversations.migrationProgress(id));
    };

    await conversations.migrateStored(id);

    expect(await seen[0]).toEqual({ state: 'running', phase: 'writing', done: 1, total: 4 });
    expect(await conversations.migrationProgress(id)).toEqual({ state: 'idle' });
  });

  it('is refused as before when the chain refuses the conversation, and nothing is built', async () => {
    const { store, id, conversations, problems } = await preChannelConversation();
    const line = `Conversation ${id} is stuck at format 0: step stream-to-channels cannot run for it (it has no input, or a read was refused), so it was not opened; earlier steps may already have run; run \`sheavly conversations migrate\`, or fix the conversation and try again`;

    store.onMakeCurrent = () =>
      Promise.reject(new ConversationFormatError({ format: 'not_current', message: line }));

    await expect(conversations.migrateStored(id)).rejects.toMatchObject({
      name: 'ConversationsError',
      reason: 'storage_failed',
      message: line,
    });
    expect(store.creates).toBe(0);
    expect(store.streamReads).toBe(0);
    expect(problems).toEqual([]);
  });

  it('answers has_channels, not migrated, for a conversation an earlier access of this process already made current', async () => {
    const { id, conversations } = await preChannelConversation();

    await conversations.reopen(id);
    await conversations.close(id);

    expect(await conversations.migrateStored(id)).toEqual({ outcome: 'has_channels' });
  });

  it('clears the progress after a refused migration, so a later status is idle', async () => {
    const { store, id, conversations } = await preChannelConversation();

    store.onMakeCurrent = () =>
      Promise.reject(
        new ConversationFormatError({
          format: 'not_current',
          message: `Conversation ${id} is stuck`,
        }),
      );

    await expect(conversations.migrateStored(id)).rejects.toMatchObject({
      reason: 'storage_failed',
    });
    expect(await conversations.migrationProgress(id)).toEqual({ state: 'idle' });
  });

  it('answers failed with the closed reason when the store fails, and tries again next time', async () => {
    const { store, id, conversations, problems } = await preChannelConversation();

    store.onMakeCurrent = () =>
      Promise.reject(new StoreError({ reason: 'quota', message: '/private/secret-folder' }));

    expect(await conversations.migrateStored(id)).toEqual({ outcome: 'failed', reason: 'quota' });
    expect(problems.map(({ kind }) => kind)).toEqual(['migration_failed']);
    expect(JSON.stringify(problems)).not.toContain('secret-folder');

    store.onMakeCurrent = undefined;

    expect(await conversations.migrateStored(id)).toEqual({ outcome: 'migrated' });
  });

  it('answers failed with unexpected for anything that is no store error, and never quotes it', async () => {
    const { store, id, conversations, problems } = await preChannelConversation();

    store.onMakeCurrent = () => Promise.reject(new TypeError('/private/secret-folder'));

    expect(await conversations.migrateStored(id)).toEqual({
      outcome: 'failed',
      reason: 'unexpected',
    });
    expect(JSON.stringify(problems)).not.toContain('secret-folder');
  });
});

describe('the outcome, read from what the chain reports', () => {
  const upgrade = (from: number, steps: number): MadeCurrent => ({
    from,
    to: from + steps,
    steps,
    current: true,
  });

  it.each([
    ['an upgrade that began at 0', upgrade(0, 5), 'migrated'],
    ['an upgrade that began at 1', upgrade(1, 4), 'migrated'],
    ['an upgrade that began at the channel layout', upgrade(2, 3), 'has_channels'],
    ['an upgrade of the history only', upgrade(4, 1), 'has_channels'],
    ['no step run', upgrade(5, 0), 'has_channels'],
    [
      'an optional step that failed, opened at its version',
      { from: 3, to: 3, steps: 0, current: false, skipped: 'index-effort' },
      'has_channels',
    ],
  ] as const)('is %s: %s', async (_name, report, outcome) => {
    const { store, id, conversations } = await preChannelConversation();

    await store.makeCurrent(id);
    reporting({ store, report });

    expect(await conversations.migrateStored(id)).toEqual({ outcome });
  });

  it('is nothing_to_migrate when the chain made nothing and the conversation has no channels', async () => {
    const { store, id } = await preChannelConversation();
    const empty = await indexOnlyCopyOf({ source: store, id });

    reporting({ store: empty, report: upgrade(5, 0) });

    const { conversations } = scriptedConversations({ store: empty, replies: [] });

    expect(await conversations.migrateStored(id)).toEqual({ outcome: 'nothing_to_migrate' });
  });
});
