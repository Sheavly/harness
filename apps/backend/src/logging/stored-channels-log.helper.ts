import type { StoredChannelsProblem } from '@sheavly/host/conversations/conversations.types';
import { LOG_EVENT } from './logging.constants.js';
import type { BackendLogs } from './logging.types.js';

/**
 * Writes what a reopen found wrong with a stored conversation's agent channels to that
 * conversation's log, as a warning (the conversation opened all the same). The entry carries the
 * kind of problem, a store's reason or an error's name, a few node ids and how many there are:
 * never a message, a path or anything stored.
 */
export function logStoredChannelsProblem(params: {
  logs: BackendLogs;
  problem: StoredChannelsProblem;
}): void {
  const { logs, problem } = params;
  const logger = logs.conversation(problem.id);

  if (problem.kind === 'migration_failed') {
    // The code says whether the failure is kept (so the next open skips) or tried again at it.
    logger.warn(LOG_EVENT.STORED_CHANNELS_PROBLEM, {
      code: problem.recorded ? 'migration_failed_recorded' : problem.kind,
      reason: problem.error,
    });
  } else if (problem.kind === 'migration_skipped') {
    logger.warn(LOG_EVENT.STORED_CHANNELS_PROBLEM, { code: problem.kind });
  } else {
    logger.warn(LOG_EVENT.STORED_CHANNELS_PROBLEM, {
      code: problem.kind,
      channels: problem.channels.join(','),
      count: problem.count,
    });
  }
}
