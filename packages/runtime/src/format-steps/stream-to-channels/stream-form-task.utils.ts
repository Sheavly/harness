/** Whether `value` is an object with string keys, which an older file's value may or may not be. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * A task snapshot as the first versions wrote it: no `kind`, because the only background work then
 * was a command and a snapshot never named a session. It is read as `task`, the kind of a command.
 * A service cannot be told from a command in that form, so none is invented. A snapshot that has a
 * `kind` (valid or not) is left for the schema to judge.
 */
function readLegacyTask(value: unknown): unknown {
  const named = isRecord(value) && Object.hasOwn(value, 'kind');

  return isRecord(value) && !named ? Object.assign({}, value, { kind: 'task' }) : value;
}

/**
 * A notice that carries task snapshots (`task-finished`, or the `notices` of `tasks-finished`). It
 * does not look at the notice's kind: a `task` or `notices` on another kind is read the same way,
 * and the schema, which does not know those keys there, judges the result.
 */
function readLegacyNotice(notice: unknown): unknown {
  if (!isRecord(notice)) return notice;

  const mapped: Record<string, unknown> = { ...notice };

  if (notice.task !== undefined) mapped.task = readLegacyTask(notice.task);

  if (Array.isArray(notice.notices)) mapped.notices = notice.notices.map(readLegacyNotice);

  return mapped;
}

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
