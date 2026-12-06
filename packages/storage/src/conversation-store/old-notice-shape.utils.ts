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
export function readLegacyTask(value: unknown): unknown {
  if (!isRecord(value) || 'kind' in value) return value;

  return { ...value, kind: 'task' };
}

/**
 * A notice that carries task snapshots (`task-finished`, or the `notices` of `tasks-finished`). It
 * does not look at the notice's kind: a `task` or `notices` on another kind is read the same way,
 * and the schema, which does not know those keys there, judges the result.
 */
export function readLegacyNotice(notice: unknown): unknown {
  if (!isRecord(notice)) return notice;

  const { task, notices } = notice;

  return {
    ...notice,
    ...(task !== undefined && { task: readLegacyTask(task) }),
    ...(Array.isArray(notices) && { notices: notices.map(readLegacyNotice) }),
  };
}

/**
 * A line of a history log as an older version wrote it: a `notice` entry whose task snapshots have
 * no `kind` (see `readLegacyTask`). Any other line, and any shape this does not know, is returned
 * as it is for the schema to judge, so a record that matches no known shape still fails the read.
 * Nothing is dropped, so the `seq` of every record stays what the file says.
 */
export function readLegacyHistoryRecord(input: unknown): unknown {
  if (!isRecord(input) || !isRecord(input.entry) || input.entry.role !== 'notice') return input;

  return { ...input, entry: { ...input.entry, notice: readLegacyNotice(input.entry.notice) } };
}
