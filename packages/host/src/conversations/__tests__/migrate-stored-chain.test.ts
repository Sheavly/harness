import { describe, expect, it } from 'vitest';
import { ConversationFormatError } from '@sheavly/core/errors/format.errors';
import { StoreError } from '@sheavly/core/errors/store.errors';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { Conversations } from '../conversations.service.js';
import { FormatWatch } from '../format-watch.service.js';
import { migratePreChannelConversation } from '../pre-channel-migration.helper.js';
import {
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

/**
 * What a store that runs the chain does when asked to make the conversation current: here the
 * migration the chain's first steps wrap, run by the store itself, and told to `watch` as the
 * backend tells it.
 */
function chainThatMigrates(params: { store: PreChannelStore; watch: FormatWatch }) {
  const { store, watch } = params;

  store.onMakeCurrent = async (id: ConversationId) => {
    watch.progress({ id, done: 0, total: 3 });
    await migratePreChannelConversation({ store, id });
    watch.upgraded(id);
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

  it('finds what the chain left, writes nothing of its own, and answers migrated for what the chain upgraded', async () => {
    const { store, id } = await preChannelConversation({ prompts: 2 });
    const watch = new FormatWatch();
    const conversations = hostWatching({ store, watch });

    chainThatMigrates({ store, watch });

    expect(await conversations.migrateStored(id)).toEqual({ outcome: 'migrated' });
    // One set was created, by the chain; the host's own migration found its channels.
    expect(store.creates).toBe(1);
    expect(await store.channels(id)).toContain('a1');
  });

  it('answers has_channels, as before, for a conversation the chain left as it was and that has channels', async () => {
    const { store, id } = await preChannelConversation();
    const watch = new FormatWatch();
    const conversations = hostWatching({ store, watch });

    await migratePreChannelConversation({ store, id });

    expect(await conversations.migrateStored(id)).toEqual({ outcome: 'has_channels' });
    expect(store.creates).toBe(1);
  });

  it('shows the chain’s progress as the migration’s, and none once it is done', async () => {
    const { store, id } = await preChannelConversation();
    const watch = new FormatWatch();
    const conversations = hostWatching({ store, watch });
    const seen: ReturnType<Conversations['migrationProgress']>[] = [];

    store.onMakeCurrent = async () => {
      watch.progress({ id, done: 1, total: 4 });
      seen.push(conversations.migrationProgress(id));
    };

    await conversations.migrateStored(id);

    expect(await seen[0]).toEqual({ state: 'running', phase: 'writing', done: 1, total: 4 });
    expect(await conversations.migrationProgress(id)).toEqual({ state: 'idle' });
  });

  it('is refused as before when the chain refuses the conversation, and the host’s own migration is not tried', async () => {
    const { store, id, conversations, problems } = await preChannelConversation();
    const line = `Conversation ${id} is stored in format 9, newer than the format 5 this program reads`;

    store.onMakeCurrent = () =>
      Promise.reject(new ConversationFormatError({ format: 'newer_version', message: line }));

    await expect(conversations.migrateStored(id)).rejects.toMatchObject({
      name: 'ConversationsError',
      reason: 'storage_failed',
      message: line,
    });
    expect(store.creates).toBe(0);
    expect(store.streamReads).toBe(0);
    expect(problems).toEqual([]);
  });

  it('answers failed with the closed reason when the chain fails on storage, and tries again next time', async () => {
    const { store, id, conversations, problems } = await preChannelConversation();

    store.onMakeCurrent = () =>
      Promise.reject(new StoreError({ reason: 'quota', message: '/private/secret-folder' }));

    expect(await conversations.migrateStored(id)).toEqual({ outcome: 'failed', reason: 'quota' });
    expect(problems.map(({ kind }) => kind)).toEqual(['pre_channel_failed']);
    expect(JSON.stringify(problems)).not.toContain('secret-folder');

    store.onMakeCurrent = undefined;

    expect(await conversations.migrateStored(id)).toEqual({ outcome: 'migrated' });
  });
});
