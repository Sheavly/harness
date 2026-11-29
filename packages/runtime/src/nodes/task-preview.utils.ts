import { HIGH_SURROGATES, LOW_SURROGATES } from '@sheavly/protocol/item/item.constants';
import { cutAtCodePoint } from '@sheavly/protocol/item/item.utils';
import type { TaskInfo } from '@sheavly/protocol/task/task.types';
import { MAX_TASK_PREVIEW_OUTPUT_CHARS, MAX_TASK_PREVIEW_TEXT_CHARS } from './nodes.constants.js';

type TextField = 'command' | 'description' | 'error' | 'reason';

/** The last `max` UTF-16 code units of `text`, one fewer when the cut would fall inside a surrogate pair. */
function tailAtCodePoint(params: { text: string; max: number }): string {
  const { text, max } = params;

  if (text.length <= max) return text;

  const from = text.length - max;
  const first = text.charCodeAt(from);
  const before = text.charCodeAt(from - 1);
  const inPair =
    first >= LOW_SURROGATES.first &&
    first <= LOW_SURROGATES.last &&
    before >= HIGH_SURROGATES.first &&
    before <= HIGH_SURROGATES.last;

  return text.slice(inPair ? from + 1 : from);
}

/** `info` with the end of its output only, or `info` itself when the output is within the bound. */
function withOutputPreview(info: TaskInfo): TaskInfo {
  const output = tailAtCodePoint({ text: info.output, max: MAX_TASK_PREVIEW_OUTPUT_CHARS });

  return output === info.output ? info : { ...info, output };
}

/** `info` with the start of its `field` only, or `info` itself when it is absent or within the bound. */
function withTextPreview(params: { info: TaskInfo; field: TextField }): TaskInfo {
  const { info, field } = params;
  const text = info[field];

  if (text === undefined) return info;

  const cut = cutAtCodePoint({ text, max: MAX_TASK_PREVIEW_TEXT_CHARS });

  return cut === text ? info : { ...info, [field]: cut };
}

/** `info` with the start of the reason its output log is incomplete only, or `info` itself. */
function withLogReasonPreview(info: TaskInfo): TaskInfo {
  const { outputLog } = info;

  if (outputLog?.reason === undefined) return info;

  const reason = cutAtCodePoint({ text: outputLog.reason, max: MAX_TASK_PREVIEW_TEXT_CHARS });

  return reason === outputLog.reason ? info : { ...info, outputLog: { ...outputLog, reason } };
}

/**
 * The forms of a launched task's snapshot to try when its item does not fit, each one lighter than
 * the one before: first its output cut to its last characters, then, one after the other, its
 * command, error, description and reasons cut to their first. A form that would equal the one
 * before is left out, so the list is empty when the task is within every bound. These are previews: the
 * schema has no marker for a cut task, and the complete output is in the task's output log. Each
 * field is cut, never left out, as the schema requires a command, a description and an output, and
 * an incomplete log its reason.
 */
export function taskInfoPreviews(info: TaskInfo): TaskInfo[] {
  const steps: ((from: TaskInfo) => TaskInfo)[] = [
    withOutputPreview,
    (from) => withTextPreview({ info: from, field: 'command' }),
    (from) => withTextPreview({ info: from, field: 'error' }),
    (from) => withTextPreview({ info: from, field: 'description' }),
    (from) => withTextPreview({ info: from, field: 'reason' }),
    withLogReasonPreview,
  ];
  const previews: TaskInfo[] = [];
  let lighter = info;

  for (const step of steps) {
    const next = step(lighter);

    if (next === lighter) continue;

    previews.push(next);
    lighter = next;
  }

  return previews;
}
