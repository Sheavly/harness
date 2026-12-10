import type { FormatEvent } from '@sheavly/storage/conversation-format/format-upgrade.types';
import { LOG_EVENT } from './logging.constants.js';
import type { BackendLogs } from './logging.types.js';

/**
 * Writes what a conversation's stored form came to: an upgrade that ran (the versions it went
 * between, how many steps, how long) into that conversation's log as information, and a refusal
 * (its closed reason) into the server's log as a warning, since a conversation that was refused is
 * not to be touched, its log file included. Counts and a closed reason only: never a path or
 * anything stored.
 */
export function logFormatEvent(params: { logs: BackendLogs; event: FormatEvent }): void {
  const { logs, event } = params;

  // How far a step is belongs to whoever asked for the upgrade, never to a log line per channel.
  if (event.kind === 'progress') return;

  if (event.kind === 'upgraded') {
    logs.conversation(event.id).info(LOG_EVENT.FORMAT_UPGRADED, {
      fromVersion: event.from,
      toVersion: event.to,
      count: event.steps,
      durationMs: event.durationMs,
    });

    return;
  }

  if (event.kind === 'step_skipped') {
    logs.server.warn(LOG_EVENT.FORMAT_STEP_SKIPPED, {
      conversationId: event.id,
      code: event.step,
      fromVersion: event.from,
    });

    return;
  }

  logs.server.warn(LOG_EVENT.FORMAT_REFUSED, { conversationId: event.id, reason: event.reason });
}
