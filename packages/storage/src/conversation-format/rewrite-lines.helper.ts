import { lstat } from 'node:fs/promises';
import { StoreError } from '@sheavly/core/errors/store.errors';
import { PRIVATE_FILE_MODE } from '../json-file/json-file.constants.js';
import { readTextLinesAt } from '../jsonl-file/jsonl-file.helper.js';
import { keepFileOnce, writeNewTextLog } from '../jsonl-file/new-file.helper.js';
import { MAX_REPLACED_FILE_BYTES } from './format-version.constants.js';
import { replaceDurably } from './replace-durably.helper.js';

/**
 * What a file looked like when the rewrite began: if it looks otherwise before the rename,
 * something wrote it. A file that is a link (not followed) or not a regular file is refused: a
 * rename over a link would replace the link and leave what it points to as it was.
 */
async function fingerprintOf(file: string): Promise<string> {
  const info = await lstat(file);

  if (!info.isFile()) {
    throw new StoreError({
      reason: 'failed',
      message: 'A history that is a link or not a regular file is not rewritten',
    });
  }

  const { size, mtimeMs, ino } = info;

  return `${String(ino)}:${String(size)}:${String(mtimeMs)}`;
}

/**
 * The lines of `file` for the new file: a line `change` answers `undefined` for is passed on as the
 * bytes it has, and any other is the text `change` made of it. A last line with no newline (a write
 * cut off by a crash, not yet trimmed by the writer) is passed on as the bytes it has and without a
 * newline, and `change` is not asked about it: it is not a record yet.
 */
async function* changedLines(params: {
  file: string;
  change: (text: string) => string | undefined;
}): AsyncGenerator<string | Buffer | { unterminated: Buffer }> {
  for await (const { text, raw, terminated } of readTextLinesAt({ file: params.file })) {
    if (terminated) {
      yield params.change(text) ?? raw;
    } else {
      yield { unterminated: raw };
    }
  }
}

/**
 * Rewrites `file` line by line into `<file>.replace`, one line held at a time, made durable and
 * renamed over `file` (see `replaceDurably`). Before the rename the file is looked at again: one
 * that changed since the rewrite began (an append) is not replaced, so a line written meanwhile is
 * never lost, and the temporary file is removed. The original stays as `backup`: another name for
 * the same bytes when the file system links (no copy is made and the file's own name goes to the
 * new one), a copy of them when it does not (`keepFileOnce`); an existing `backup` is kept, so it
 * can be older than the file. Throws a `StoreError` when the file changed, is a link, is bigger
 * than `MAX_REPLACED_FILE_BYTES`, or cannot be written or kept.
 */
export async function rewriteLines(params: {
  file: string;
  backup: string;
  change: (text: string) => string | undefined;
}): Promise<void> {
  const { file, backup, change } = params;
  const began = await fingerprintOf(file);

  await replaceDurably({
    file,
    write: async (temp) => {
      await writeNewTextLog({
        file: temp,
        mode: PRIVATE_FILE_MODE,
        lines: changedLines({ file, change }),
        maxBytes: MAX_REPLACED_FILE_BYTES,
      });

      if ((await fingerprintOf(file)) !== began) {
        throw new StoreError({
          reason: 'failed',
          message: 'A history changed while it was rewritten, so it was left as it was',
        });
      }

      await keepFileOnce({ from: file, to: backup });
    },
  });
}
