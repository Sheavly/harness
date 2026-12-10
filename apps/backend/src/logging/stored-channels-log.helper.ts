import type { StoredChannelsProblem } from '@sheavly/host/conversations/conversations.types';
import { LOG_EVENT } from './logging.constants.js';
import type { BackendLogs } from './logging.types.js';

/** Problems as `kind:count` pairs in one string, for a log field: kinds and counts, nothing stored. */
function countsOf(problems: readonly { kind: string; count: number }[]): string {
  return problems.map(({ kind, count }) => `${kind}:${String(count)}`).join(',');
}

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

  if (problem.kind === 'pre_channel_started') {
    logger.info(LOG_EVENT.MIGRATING_PRE_CHANNEL, {});
  } else if (problem.kind === 'pre_channel_migrated') {
    const { windowJoined, unjoinedPrompts, lostNodes, warnings } = problem;

    logger.info(LOG_EVENT.PRE_CHANNEL_MIGRATED, {
      count: problem.channelCount,
      durationMs: problem.durationMs,
      code: countsOf([
        { kind: 'window_joined', count: windowJoined },
        { kind: 'unjoined_prompts', count: unjoinedPrompts },
        { kind: 'lost_nodes', count: lostNodes },
        ...warnings,
      ]),
    });
  } else if (problem.kind === 'pre_channel_failed') {
    logger.warn(LOG_EVENT.STORED_CHANNELS_PROBLEM, {
      code: problem.kind,
      reason: [problem.reason, countsOf(problem.problems)].filter(Boolean).join(' '),
      durationMs: problem.durationMs,
    });
  } else if (problem.kind === 'migration_failed') {
    // The code says whether the failure is kept (so the next open skips) or tried again at it.
    logger.warn(LOG_EVENT.STORED_CHANNELS_PROBLEM, {
      code: problem.recorded ? 'migration_failed_recorded' : problem.kind,
      reason: problem.error,
    });
  } else if (problem.kind === 'restore_gaps') {
    logger.warn(LOG_EVENT.STORED_CHANNELS_PROBLEM, {
      code: problem.kind,
      reason: countsOf([
        { kind: 'lost_sessions', count: problem.lostSessions },
        { kind: 'facts_unknown', count: problem.factsUnknown },
      ]),
    });
  } else if (
    problem.kind === 'agent_report_lost' ||
    problem.kind === 'agent_report_owed' ||
    problem.kind === 'agent_history_unreadable' ||
    problem.kind === 'agent_channel_unreadable'
  ) {
    logger.warn(LOG_EVENT.STORED_CHANNELS_PROBLEM, {
      code: problem.kind,
      sessionId: problem.session,
    });
  } else if (problem.kind === 'announce_failed') {
    logger.warn(LOG_EVENT.STORED_CHANNELS_PROBLEM, { code: problem.kind });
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
