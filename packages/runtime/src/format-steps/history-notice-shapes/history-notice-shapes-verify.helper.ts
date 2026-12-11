import type { ConversationFiles } from '@sheavly/core/store/format.types';
import { BACKUP_SUFFIX } from './history-notice-shapes.constants.js';
import type { RewriteRecord } from './history-notice-shapes.types.js';
import { historyFilesOf, fileStateOf } from './history-notice-shapes-scan.helper.js';
import { isRecord, readLine } from './history-notice-shapes-line.utils.js';

/** The `seq` a line says, `undefined` for a line that is not JSON or has none. */
function seqOf(text: string): unknown {
  try {
    const record: unknown = JSON.parse(text);

    return isRecord(record) ? record.seq : undefined;
  } catch (caughtError) {
    // Text that is not JSON has no `seq`; any other failure is not ours to hide.
    if (caughtError instanceof SyntaxError) return undefined;
    throw caughtError;
  }
}

/**
 * Whether `now`, the line of the rewritten file, is what `before`, the line of the original at the
 * same place, must have become: the same text when `before` was not an old notice, and when it was,
 * the text the mapping makes of it, with the same `seq` (read from both, not taken from the
 * mapping) and itself no longer old.
 */
function isRightLine(params: { before: string; now: string }): boolean {
  const { before, now } = params;
  const line = readLine(before);

  if (line.state !== 'old') return now === before;

  return (
    now === line.rewritten && readLine(now).state === 'current' && seqOf(now) === seqOf(before)
  );
}

/**
 * Whether the history `name` is the original `backup` with its old notices mapped and nothing else:
 * as many lines, each the same text but for the old notices, which are the mapping's. Both files are
 * read together, one line of each held at a time.
 */
async function isOriginalMapped(params: {
  files: ConversationFiles;
  name: string;
  backup: string;
}): Promise<boolean> {
  const { files, name, backup } = params;
  const before = files.readTextLines(backup)[Symbol.asyncIterator]();
  const now = files.readTextLines(name)[Symbol.asyncIterator]();

  try {
    for (;;) {
      const [was, is] = [await before.next(), await now.next()];

      if (was.done === true || is.done === true) return was.done === is.done;
      if (!isRightLine({ before: was.value.text, now: is.value.text })) return false;
    }
  } finally {
    await before.return?.();
    await now.return?.();
  }
}

/** How many lines with a newline the history `name` has: a last line cut off is not one. */
async function recordLinesIn(params: { files: ConversationFiles; name: string }): Promise<number> {
  let lines = 0;

  for await (const { terminated } of params.files.readTextLines(params.name)) {
    if (terminated) lines += 1;
  }

  return lines;
}

/**
 * Whether every history of the conversation is current and, for each one this run rewrote
 * (`rewritten`, what the run recorded), has the lines the run read, and when the run made its
 * backup is that original with its old notices mapped and nothing else (line count, order, every
 * `seq` and every other line as they were). A backup that was there before the run is older than
 * the file the run read, so it is not compared with.
 */
export async function areHistoriesRewritten(params: {
  files: ConversationFiles;
  rewritten: ReadonlyMap<string, RewriteRecord>;
}): Promise<boolean> {
  const { files, rewritten } = params;

  for (const name of await historyFilesOf(files)) {
    if ((await fileStateOf({ files, name })) !== 'current') return false;
  }

  for (const [name, record] of rewritten) {
    if ((await recordLinesIn({ files, name })) !== record.lines) return false;

    const backup = `${name}${BACKUP_SUFFIX}`;

    if (record.backupCreated && !(await isOriginalMapped({ files, name, backup }))) return false;
  }

  return true;
}
