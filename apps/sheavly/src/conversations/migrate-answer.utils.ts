import type { MigrateStoredResult } from '@sheavly/client/client/migrate-stored.types';
import type { ListedConversation } from './conversations.types.js';
import type { MigrationResult } from './migrate.types.js';

/**
 * What the client's answer for conversation `id` comes to. A `migrated` that was found out by a
 * re-send after the first call timed out stays `migrated` (the first call made the channels) and
 * keeps its flag, so its line can say it finished while this process waited.
 */
export function resultOf(params: {
  id: ListedConversation['id'];
  answer: MigrateStoredResult;
}): MigrationResult {
  const { id, answer } = params;

  if (answer.outcome === 'failed') return { id, kind: 'failed', reason: answer.reason ?? 'failed' };

  if (answer.outcome === 'migrated') {
    return { id, kind: 'migrated', ...(answer.afterTimeout ? { afterTimeout: true } : {}) };
  }

  return { id, kind: answer.outcome };
}
