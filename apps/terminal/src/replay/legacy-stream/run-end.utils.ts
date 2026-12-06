import type { LegacyStreamEntry } from '@sheavly/core/store/legacy-stream.types';
import type { RunOutcome } from '@sheavly/protocol/session/session.types';
import { isMainSession } from '@sheavly/protocol/session/session.utils';

/**
 * How the main session's run ended, if `entry` is where it ends, else undefined. A run ends with
 * the main session's `done`, whichever way it ended: a failed run emits `done` with reason
 * `failed` after `run_failed`. The summary of an old stream asks this instead of matching entries
 * itself.
 */
export function runEnd(entry: LegacyStreamEntry): RunOutcome | undefined {
  if (entry.kind !== 'event' || entry.event.type !== 'done') return undefined;
  if (!isMainSession(entry.event.session)) return undefined;

  return entry.event.reason;
}
