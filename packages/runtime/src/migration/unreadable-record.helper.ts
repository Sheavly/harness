import { StoreError } from '@sheavly/core/errors/store.errors';
import type { ConversationStore, UnreadableRecord } from '@sheavly/core/store/store.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { MAX_FAILURE_REASON_CHARS, UNREADABLE_RECORD_REVISION } from './migration.constants.js';
import type { RememberedRuns } from './migration.types.js';
import {
  currentRecord,
  nodeChannelStats,
  recordOf,
  sameRecord,
} from './unreadable-record.utils.js';

type MigrationStore = Pick<ConversationStore, 'migrateChannels'>;

/**
 * What the store remembers of earlier runs of conversation `id`'s migration, and the stat of each
 * node channel, read before any channel is. `undefined` when the store cannot say: the record is
 * a hint, so a store that fails to give it means every channel is read, as when there is none.
 */
export async function rememberedRuns(params: {
  store: MigrationStore;
  id: ConversationId;
}): Promise<RememberedRuns | undefined> {
  const migrations = params.store.migrateChannels(params.id);

  try {
    const record = currentRecord(await migrations.unreadable());

    return { record, stats: nodeChannelStats(await migrations.statChannels()) };
  } catch (caughtError) {
    // Only a store's own failure is meant: the hint is lost, the channels are read.
    if (caughtError instanceof StoreError) return undefined;
    throw caughtError;
  }
}

/**
 * Keeps which of the candidates `unreadable` cannot be read, each with its stat as `remembered`
 * saw it, when that differs from what is kept: a run that finds what the record says writes
 * nothing, and one with no unreadable candidate removes a record that is there.
 */
export async function keepUnreadableChannels(params: {
  store: MigrationStore;
  id: ConversationId;
  remembered: RememberedRuns;
  unreadable: readonly string[];
}): Promise<void> {
  const { store, id, remembered, unreadable } = params;
  const next = recordOf({ unreadable, stats: remembered.stats });

  if (sameRecord({ existing: remembered.record, next })) return;

  await noteBestEffort({ store, id, record: next });
}

/**
 * Removes what is kept for conversation `id`, when something is: a redo that succeeded finished
 * what a failed run began, so a failure that run kept is not true any more, and the unreadable
 * channels were not looked at in a redo. Whatever record is there is removed, of any revision.
 * Never rejects for an `Error`: the migration has already succeeded when this runs.
 */
export async function clearUnreadableRecord(params: {
  store: MigrationStore;
  id: ConversationId;
}): Promise<void> {
  const { store, id } = params;

  try {
    if ((await store.migrateChannels(id).unreadable()) === undefined) return;

    await noteBestEffort({
      store,
      id,
      record: { revision: UNREADABLE_RECORD_REVISION, channels: [] },
    });
  } catch (caughtError) {
    // The migration has already succeeded and the record is only a hint, so no error of reading or
    // removing it may turn that success into a failed migration. A thrown non-Error is a bug.
    if (!(caughtError instanceof Error)) throw caughtError;
  }
}

/**
 * Keeps that the migration of conversation `id` failed as a whole, `reason` being a store's reason
 * or an error's name (never its message), with the stat of every node channel as it is now, so the
 * next run can tell that nothing changed. Never rejects for a store's failure: the record is a hint
 * and the failure is already being handled by the caller.
 */
export async function recordMigrationFailure(params: {
  store: MigrationStore;
  id: ConversationId;
  reason: string;
}): Promise<void> {
  const { store, id, reason } = params;
  const migrations = store.migrateChannels(id);

  try {
    const sizes = nodeChannelStats(await migrations.statChannels());

    await migrations.noteUnreadable({
      revision: UNREADABLE_RECORD_REVISION,
      channels: [],
      failure: { reason: reason.slice(0, MAX_FAILURE_REASON_CHARS) || 'unknown', sizes },
    });
  } catch (caughtError) {
    // A hint that cannot be kept costs the next open a read, nothing more.
    if (!(caughtError instanceof StoreError)) throw caughtError;
  }
}

async function noteBestEffort(params: {
  store: MigrationStore;
  id: ConversationId;
  record: UnreadableRecord;
}): Promise<void> {
  try {
    await params.store.migrateChannels(params.id).noteUnreadable(params.record);
  } catch (caughtError) {
    // A hint that cannot be kept must not fail a migration that is otherwise going well.
    if (!(caughtError instanceof StoreError)) throw caughtError;
  }
}
