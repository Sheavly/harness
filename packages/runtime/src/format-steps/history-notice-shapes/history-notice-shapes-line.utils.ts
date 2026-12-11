import { NOTICE_KEY_MARK, TASK_KIND, TASK_KIND_KEY } from './history-notice-shapes.constants.js';
import type { LineState } from './history-notice-shapes.types.js';

/** What a mapping made of a value, and whether it is not the value it was given. */
type Mapped = { value: unknown; changed: boolean };

/** Whether `value` is an object with string keys, which a stored line's value may or may not be. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * THE FROZEN SHAPE. A task snapshot as the first versions wrote it has no `kind` (the only
 * background work then was a command), and is `task`, the kind of a command, with `kind` as its
 * last key. A snapshot with a `kind`, valid or not, is left as it is. This is a copy of what the
 * history reader's mapping does, written here so that a later change to that mapping cannot change
 * what the step writes.
 */
function mappedTask(value: unknown): Mapped {
  if (!isRecord(value) || TASK_KIND_KEY in value) return { value, changed: false };

  return { value: { ...value, [TASK_KIND_KEY]: TASK_KIND }, changed: true };
}

/**
 * A notice with the task snapshots it carries mapped: the `task` of a `task-finished`, and the
 * `notices` of a `tasks-finished`, each of which is a notice itself. The notice's kind is not
 * looked at, as the reader's mapping does not look at it.
 */
function mappedNotice(notice: unknown): Mapped {
  if (!isRecord(notice)) return { value: notice, changed: false };

  const { task, notices } = notice;
  const mappedTaskOf = task === undefined ? undefined : mappedTask(task);
  const mappedNotices = Array.isArray(notices) ? notices.map(mappedNotice) : undefined;
  const changed =
    mappedTaskOf?.changed === true || mappedNotices?.some((each) => each.changed) === true;

  if (!changed) return { value: notice, changed: false };

  return {
    value: {
      ...notice,
      ...(mappedTaskOf && { task: mappedTaskOf.value }),
      ...(mappedNotices && { notices: mappedNotices.map((each) => each.value) }),
    },
    changed: true,
  };
}

/**
 * What one line of a history is. A line without the key `notice` is `current` and is not parsed:
 * only a notice holds a task snapshot, and a line that merely names the key in its text is parsed,
 * found not to be one and passed. A notice entry whose snapshots all have their `kind` is `current`
 * too; one with a snapshot without it is `old`, with the line's own JSON written again with the
 * snapshots mapped and every other key as it was, in its place, `seq` included. A line that could
 * be a notice and is not a JSON record is `damaged`.
 */
export function readLine(text: string): LineState {
  if (!text.includes(NOTICE_KEY_MARK)) return { state: 'current' };

  let record: unknown;

  try {
    record = JSON.parse(text);
  } catch (caughtError) {
    // Text that is not JSON is damage in the data; any other failure is not ours to hide.
    if (caughtError instanceof SyntaxError) return { state: 'damaged' };
    throw caughtError;
  }

  if (!isRecord(record)) return { state: 'damaged' };

  const { entry } = record;

  if (!isRecord(entry) || entry.role !== 'notice') return { state: 'current' };

  const notice = mappedNotice(entry.notice);

  if (!notice.changed) return { state: 'current' };

  return {
    state: 'old',
    rewritten: JSON.stringify({ ...record, entry: { ...entry, notice: notice.value } }),
  };
}

/** The text a line becomes, or `undefined` when it stays as the bytes it has: the step's `change`. */
export function changedText(text: string): string | undefined {
  const line = readLine(text);

  return line.state === 'old' ? line.rewritten : undefined;
}
