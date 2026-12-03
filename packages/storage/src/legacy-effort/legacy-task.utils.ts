function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * A task snapshot as the first versions wrote it: no `kind`, because the only background work then
 * was a command and a snapshot never named a session. It is read as `task`, the kind of a command.
 * A service cannot be told from a command in that form, so none is invented. A snapshot that has a
 * `kind` (valid or not) is left for the schema to judge.
 */
function readLegacyTask(value: unknown): unknown {
  if (!isRecord(value) || 'kind' in value) return value;

  return { ...value, kind: 'task' };
}

/** A notice that carries task snapshots (`task-finished`, or the `notices` of `tasks-finished`). */
function readLegacyNotice(notice: unknown): unknown {
  if (!isRecord(notice)) return notice;

  const { task, notices } = notice;

  return {
    ...notice,
    ...(task !== undefined && { task: readLegacyTask(task) }),
    ...(Array.isArray(notices) && { notices: notices.map(readLegacyNotice) }),
  };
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
