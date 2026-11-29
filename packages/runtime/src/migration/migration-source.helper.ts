import type { ChannelEntry, ConversationStore } from '@sheavly/core/store/store.types';
import { isConversationChannel } from '@sheavly/protocol/channel/channel.utils';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { MigrationSource } from './migration.types.js';

/**
 * Where conversation `id`'s migration reads and writes. A replacement that was begun and not
 * finished is run again from the originals it kept, for exactly the channels it began with (the
 * store refuses another set, and originals kept by earlier finished runs are not among them); otherwise the live logs are read, each from its first entry, and the
 * conversation's own channels (the tree, the usage) are not looked at.
 */
export async function migrationSourceOf(params: {
  store: Pick<ConversationStore, 'channel' | 'channels' | 'migrateChannels'>;
  id: ConversationId;
}): Promise<MigrationSource> {
  const { store, id } = params;
  const migrations = store.migrateChannels(id);
  const replace = (channels: Parameters<MigrationSource['replace']>[0]) =>
    migrations.replace({ channels });

  const begun = await migrations.pending();

  if (begun.length > 0) {
    return {
      redo: true,
      channels: begun,
      read: (channel) => migrations.readOriginal(channel),
      replace,
    };
  }

  return {
    redo: false,
    channels: (await store.channels(id)).filter((channel) => !isConversationChannel(channel)),
    read: (channel) => store.channel({ id, channel }).read('start'),
    replace,
  };
}

/**
 * The first entry of a log, or none for an empty one. Stops reading after it: leaving the loop
 * closes the generator, so the rest of a long log is never read.
 */
export async function firstEntryOf(entries: AsyncIterable<ChannelEntry>) {
  for await (const entry of entries) return entry;

  return undefined;
}
