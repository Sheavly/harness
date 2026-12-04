import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { MigrateStoredResponse, MigrationStatus } from '@sheavly/protocol/store/store.types';
import type { createClient } from './client.helper.js';

/**
 * What a migration came to. `afterTimeout` is set (only) on a `migrated` that was found out by a
 * re-send, after the fetch gave up waiting: the server finished while the client waited.
 */
export type MigrateStoredResult = MigrateStoredResponse & { afterTimeout?: true };

/** What migrating one stored conversation takes. */
export type MigrateStoredParams = {
  client: ReturnType<typeof createClient>;
  id: ConversationId;
  /** How long to keep re-sending after the fetch gave up waiting (`MIGRATE_DEADLINE_MS` unless set). */
  deadlineMs?: number;
  /** Told of each status the server reports while the migration runs; with none, nothing is polled. */
  onProgress?: (status: MigrationStatus) => void;
  /** How often the status is asked for (`MIGRATE_POLL_MS` unless set). */
  pollMs?: number;
  /** The time in ms (`performance.now()` unless set), for a test that must not wait. */
  now?: () => number;
  /** Replaces the wait between two polls, for a test that must not sleep; resolves early on abort. */
  wait?: (params: { ms: number; signal: AbortSignal }) => Promise<void>;
};
