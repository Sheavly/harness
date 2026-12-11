import path from 'node:path';
import { removeTextFile, replaceFile } from '../json-file/json-file.helper.js';
import { syncFolder } from '../jsonl-file/new-file.helper.js';
import { asStoreError } from '../conversation-store/conversation-store.utils.js';
import { REPLACE_SUFFIX } from './format-version.constants.js';

/**
 * Replaces `file` with what `write` makes at the temporary file `<file>.replace` (an earlier,
 * cut-short attempt's is removed first, and `write` must sync the file it writes): the file is
 * renamed over `file` and then the folder is synced, so a crash leaves the old file or the whole
 * new one and never an empty one. An attempt that fails removes its own temporary file.
 */
export async function replaceDurably(params: {
  file: string;
  write: (temp: string) => Promise<unknown>;
}): Promise<void> {
  const { file, write } = params;
  const temp = `${file}${REPLACE_SUFFIX}`;

  try {
    await removeTextFile({ file: temp });
    await write(temp);
    await replaceFile({ from: temp, to: file });
    await syncFolder(path.dirname(file));
  } catch (caughtError) {
    await removeTextFile({ file: temp });
    throw asStoreError(caughtError);
  }
}
