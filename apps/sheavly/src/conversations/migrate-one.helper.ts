import { migrateStored } from '@sheavly/client/client/migrate-stored.helper';
import { MigrationTimeoutError, RefusedError } from '@sheavly/client/errors/client.errors';
import type { MigrationResult, ReportedMigration } from './migrate.types.js';
import type { ListedConversation } from './conversations.types.js';
import { resultOf } from './migrate-answer.utils.js';
import { clientFor } from './stored.helper.js';
import type { ChatServer } from '../chat/chat.types.js';

/** The closed code a failure that is not an outcome of the server is counted under. */
function reasonOf(caughtError: unknown): string {
  if (caughtError instanceof RefusedError) {
    return caughtError.code ?? `http_${String(caughtError.status)}`;
  }

  return caughtError instanceof MigrationTimeoutError ? 'timeout' : 'unreachable';
}

/**
 * Migrates one stored conversation through the server and says how it ended; it never throws. The
 * server's `failed` carries its closed reason code; a conversation that turned out to be live (409)
 * is a skip, not a failure; any other failure is counted under a code of its own, never its text.
 */
export async function migrateOne(params: {
  server: ChatServer;
  id: ListedConversation['id'];
  onProgress?: (status: ReportedMigration) => void;
}): Promise<MigrationResult> {
  const { server, id, onProgress } = params;

  try {
    const answer = await migrateStored({
      client: clientFor(server),
      id,
      ...(onProgress ? { onProgress } : {}),
    });

    return resultOf({ id, answer });
  } catch (caughtError) {
    if (caughtError instanceof RefusedError && caughtError.code === 'conversation_live') {
      return { id, kind: 'live' };
    }

    return { id, kind: 'failed', reason: reasonOf(caughtError) };
  }
}
