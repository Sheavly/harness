import type { ConversationStore } from '@sheavly/core/store/store.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { MigrateStoredResponse, MigrationStatus } from '@sheavly/protocol/store/store.types';
import { ConversationsError } from '../errors/conversations.errors.js';
import type { PreChannelMigration, StoredChannelsProblem } from './conversations.types.js';
import type { FormatWatch } from './format-watch.service.js';
import { migratePreChannelConversation } from './pre-channel-migration.helper.js';
import type { StoredAccess } from './stored-access.service.js';

/**
 * Gives stored conversation `id` the channels of the channel layout and does nothing else: no live
 * conversation, no new agent, no history, no repair, and its index (so its `updatedAt`), stream,
 * history and outputs are not touched; only `channels/` is added. Goes through `stored`, so it waits
 * for a close, a delete or a rename of `id`, is refused with `conversation_live` for a live or
 * reopening conversation, and a repeated call joins the one running. Throws `not_found` when the
 * host keeps no such conversation. A failure is answered with its closed reason and told to
 * `onProblem` as the reopen's is; it leaves no channels, so a later migration or reopen tries again
 * (a failed reopen writes its own channels instead).
 *
 * The migration asks the store to make the conversation current first (`makeCurrent`: a store that
 * runs the format chain upgrades it through its steps), then looks as it always did: the channels
 * then exist when it looks, and what it finds is `has_channels`; the host's own migration is the
 * second line for what the chain left. A conversation the chain refuses is refused as it always
 * was. With `watch` (what the app tells of that store's upgrades) the migration
 * follows the upgrade of `id`: its counts are the progress, and an upgrade that finished while the
 * migration ran is the migration, answered `migrated`. A conversation an earlier call already
 * upgraded is `has_channels`, as one the reopen migrated always was.
 */
export async function migrateStoredConversation(params: {
  store: ConversationStore;
  stored: StoredAccess;
  id: ConversationId;
  isLive: () => boolean;
  onProblem?: ((problem: StoredChannelsProblem) => void) | undefined;
  watch?: FormatWatch | undefined;
}): Promise<MigrateStoredResponse> {
  const { store, stored, id, isLive, onProblem, watch } = params;
  const migration = await stored.migrate({
    id,
    isLive,
    migrate: async (progress) => {
      const following = watch?.follow({
        id,
        onProgress: ({ done, total }) => {
          progress.done = done;

          if (total === undefined) return;

          progress.total = total;
          progress.phase = 'writing';
        },
      });
      let result: PreChannelMigration;
      let upgraded: boolean;

      try {
        // The chain first: the migration below is a second line that finds what the chain left.
        result = await migratePreChannelConversation({
          store,
          id,
          onProblem,
          progress,
          beforeLooking: async () => store.makeCurrent(id),
        });
      } finally {
        upgraded = following?.stop() ?? false;
      }

      // A conversation with nothing to migrate is also one that is not there: told apart only now,
      // by reading its one index, so a call for a conversation that has channels reads none.
      if (result.outcome === 'nothing_to_migrate') await requireStored({ store, id });

      return upgraded && result.outcome === 'has_channels' ? { outcome: 'migrated' } : result;
    },
  });

  return migration.outcome === 'failed'
    ? { outcome: 'failed', reason: migration.reason }
    : { outcome: migration.outcome };
}

/** How far the migration of stored conversation `id` is; `not_found` when the host keeps no such one. */
export async function migrationStatusOf(params: {
  store: ConversationStore;
  stored: StoredAccess;
  id: ConversationId;
}): Promise<MigrationStatus> {
  const { store, stored, id } = params;
  const status = stored.migrationStatus(id);

  if (status.state === 'running') return status;

  await requireStored({ store, id });

  // The migration may have begun while the index was read.
  return stored.migrationStatus(id);
}

/** Refuses a migration of a live conversation, or one being reopened, with `conversation_live`. */
export function refuseMigrationWhenBusy(params: {
  id: ConversationId;
  isBusy: () => boolean;
}): void {
  if (!params.isBusy()) return;

  throw new ConversationsError({
    reason: 'conversation_live',
    message: `Conversation ${params.id} is live or being reopened: close it first (DELETE /conversations/${params.id})`,
  });
}

async function requireStored(params: {
  store: ConversationStore;
  id: ConversationId;
}): Promise<void> {
  const { store, id } = params;

  if (await store.get(id)) return;

  throw new ConversationsError({
    reason: 'not_found',
    message: `No stored conversation ${id}: it was deleted, or never kept`,
  });
}
