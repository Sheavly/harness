import {
  isRecord,
  readLegacyNotice,
  readLegacyTask,
} from '../conversation-store/old-notice-shape.utils.js';

/**
 * An `event` entry as an older version wrote it: `task_running` and `task_completed` carry a task
 * snapshot with no `kind`, a `harness_notice` carries the same inside its notice, and a
 * `summary_failed` has no failure `kind` (a summary then failed only when the summarizer did, which
 * is `generation`). Nothing else is touched.
 */
function readLegacyEvent(event: Record<string, unknown>): unknown {
  if (event.type === 'task_running' || event.type === 'task_completed') {
    return { ...event, task: readLegacyTask(event.task) };
  }

  if (event.type === 'harness_notice') return { ...event, notice: readLegacyNotice(event.notice) };

  if (event.type === 'summary_failed' && !('kind' in event)) {
    return { ...event, kind: 'generation' };
  }

  return event;
}

/**
 * A `stream.jsonl` entry that holds a task snapshot or a summary failure as the first versions
 * wrote it, read as the current one (see `readLegacyTask` and `readLegacyEvent`). Any other entry,
 * and any shape these do not know, is returned as it is for the schema to judge, so an entry that
 * matches no known shape is still refused. Nothing is dropped.
 */
export function readLegacyTaskShapes(input: unknown): unknown {
  if (!isRecord(input)) return input;

  if (input.kind === 'task' && isRecord(input.update)) {
    return { ...input, update: { ...input.update, task: readLegacyTask(input.update.task) } };
  }

  if (input.kind === 'event' && isRecord(input.event)) {
    return { ...input, event: readLegacyEvent(input.event) };
  }

  return input;
}
