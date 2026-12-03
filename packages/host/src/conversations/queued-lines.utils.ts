import type { MessageId } from '@sheavly/protocol/message/message.types';
import type { QueuedEntry, QueuedLine, QueueView } from './conversations.types.js';

/** Whether two lists of references name the same files in the same order. */
function sameFiles(params: {
  a: QueuedEntry['attachments'];
  b: QueuedEntry['attachments'];
}): boolean {
  const { a, b } = params;

  return (
    a.length === b.length && a.every((file, index) => file.attachment === b[index]?.attachment)
  );
}

/**
 * The lines a client's edit leaves, each with its id. A line whose text and files match a line
 * that was waiting keeps that line's id (and the record the store gave its files), each old line
 * reused once and in order (so two identical lines keep their own ids); every other line gets a
 * new one from `mint`. `dropped` is the ids of the old lines nothing reused: they left the queue
 * without starting.
 */
export function replaceLines(params: {
  current: readonly QueuedLine[];
  next: readonly QueuedEntry[];
  mint: () => MessageId;
}): { lines: QueuedLine[]; dropped: MessageId[] } {
  const { current, next, mint } = params;
  const unused = [...current];
  const lines = next.map((entry) => {
    const at = unused.findIndex(
      (line) =>
        line.text === entry.text && sameFiles({ a: line.attachments, b: entry.attachments }),
    );
    const [kept] = at >= 0 ? unused.splice(at, 1) : [];

    return kept ?? { ...entry, messageId: mint() };
  });

  return { lines, dropped: unused.map(({ messageId }) => messageId) };
}

/**
 * Whether an edit's line (`text`, naming `refs`) is one of the `current` lines kept as it is, as
 * `replaceLines` would match it: each current line is claimed by one edit line only, which
 * `claimed` counts across the lines of one edit. An edit line that is not claimed is a new one.
 */
export function keepsCurrentLine(params: {
  current: readonly QueuedEntry[];
  text: string;
  refs: readonly string[];
  claimed: Map<string, number>;
}): boolean {
  const { current, text, refs, claimed } = params;
  const key = JSON.stringify([text, refs]);
  const available = current.filter(
    (line) => JSON.stringify([line.text, line.attachments.map((file) => file.attachment)]) === key,
  ).length;
  const taken = claimed.get(key) ?? 0;

  if (available <= taken) return false;
  claimed.set(key, taken + 1);

  return true;
}

/** `lines` without the line that has `messageId`. */
export function withoutLine(params: {
  lines: readonly QueuedLine[];
  messageId: MessageId;
}): QueuedLine[] {
  return params.lines.filter((line) => line.messageId !== params.messageId);
}

/**
 * `lines` as the stream and the store show a queue: the texts, and the attachments of each line
 * only when some line has any, so a queue of text is what it always was.
 */
export function viewOf(lines: readonly QueuedEntry[]): QueueView {
  const queued = lines.map(({ text }) => text);

  if (!lines.some(({ attachments }) => attachments.length > 0)) return { queued };

  return { queued, queuedAttachments: lines.map(({ attachments }) => [...attachments]) };
}

/** The lines of a stored or edited queue, each with its attachments (none when it has none). */
export function entriesOf(view: QueueView): QueuedEntry[] {
  return view.queued.map((text, index) => ({
    text,
    attachments: view.queuedAttachments?.[index] ?? [],
  }));
}
