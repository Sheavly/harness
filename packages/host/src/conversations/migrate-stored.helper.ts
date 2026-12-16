import { ConversationFormatError } from '@sheavly/core/errors/format.errors';
import { StoreError } from '@sheavly/core/errors/store.errors';
import type { ConversationStore } from '@sheavly/core/store/store.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { MigrateStoredResponse, MigrationStatus } from '@sheavly/protocol/store/store.types';
import { ConversationsError } from '../errors/conversations.errors.js';
import { CHANNEL_LAYOUT_VERSION } from './conversations.constants.js';
import type { PreChannelMigration, StoredChannelsProblem } from './conversations.types.js';
import { tellProblem } from './conversations.utils.js';
import type { FormatWatch } from './format-watch.service.js';
import { refusedForFormat } from './format-refusal.helper.js';
import type { StoredAccess } from './stored-access.service.js';

/**
 * Makes stored conversation `id` current through the store's format chain (`makeCurrent`) and
 * answers what that came to, doing nothing else: no live conversation, no new agent, no repair.
 * Goes through `stored`, so it waits for a close, a delete or a rename of `id`, is refused with
 * `conversation_live` for a live or reopening conversation, and a repeated call joins the one
 * running. Throws `not_found` when the host keeps no such conversation.
 *
 * The outcome is read from the chain's report: `migrated` when the upgrade ran from a version
 * below the channel layout (`CHANNEL_LAYOUT_VERSION`: it gave the conversation its channels or
 * its tree, in this call or in an upgrade this call joined); `has_channels` when the conversation
 * has channels and the chain gave it none (already current, or only a later step ran);
 * `nothing_to_migrate` when it has none at all. A conversation the chain refuses (newer than the
 * program, stuck below the latest version, a step that failed) is refused with `storage_failed`
 * and the refusal's own line, as a reopen's is. Any other failure is answered `failed` with its
 * closed reason and told to `onProblem`. With `watch` (what the app tells of that store's
 * upgrades) the chain's counts are the progress.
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

      try {
        return await outcomeOf({ store, id, onProblem });
      } finally {
        following?.stop();
      }
    },
  });

  return migration.outcome === 'failed'
    ? { outcome: 'failed', reason: migration.reason }
    : { outcome: migration.outcome };
}

/** What making `id` current came to, as the migration's outcome. */
async function outcomeOf(params: {
  store: ConversationStore;
  id: ConversationId;
  onProblem: ((problem: StoredChannelsProblem) => void) | undefined;
}): Promise<PreChannelMigration> {
  const { store, id, onProblem } = params;

  try {
    const made = await store.makeCurrent(id);

    if (made.steps > 0 && made.from < CHANNEL_LAYOUT_VERSION) return { outcome: 'migrated' };

    if ((await store.channels(id)).length > 0) return { outcome: 'has_channels' };
  } catch (caughtError) {
    if (caughtError instanceof ConversationFormatError) throw refusedForFormat(caughtError);

    // Never the message or the cause: they may name a path.
    const reason = caughtError instanceof StoreError ? caughtError.reason : 'unexpected';

    tellProblem({
      onProblem,
      problem: { id, kind: 'migration_failed', error: reason },
    });

    return { outcome: 'failed', reason };
  }

  // A conversation with no channels is also one that is not there: told apart by its one index.
  await requireStored({ store, id });

  return { outcome: 'nothing_to_migrate' };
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
