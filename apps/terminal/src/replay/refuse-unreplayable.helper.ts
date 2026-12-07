import { stat } from 'node:fs/promises';
import path from 'node:path';
import { isMissingPath } from '@sheavly/runtime/errors/errors.utils';
import { ReplayNotFoundError } from '../errors/replay.errors.js';
import { RUN_FILES } from '../workbook/workbook.constants.js';
import { CHANNELS_FOLDER, INDEX_FILE } from './replay.constants.js';

/** Whether `name` in `folder` is a plain file, or a folder when `directory`; a missing one is neither. */
async function has(params: {
  folder: string;
  name: string;
  directory?: boolean;
}): Promise<boolean> {
  try {
    const found = await stat(path.join(params.folder, params.name));

    return params.directory === true ? found.isDirectory() : found.isFile();
  } catch (caughtError) {
    if (isMissingPath(caughtError)) return false;
    throw caughtError;
  }
}

/**
 * Throws `ReplayNotFoundError`, with one line that says what to do, for a folder replay cannot
 * read as channels: a run folder (it holds the run's own `run.json`) predates the channel
 * recording and cannot be replayed; a conversation folder (it holds `index.json`) is migrated
 * with `sheavly conversations migrate`, after its `channels/` folder is removed when it has one
 * with no channel in it (the migration skips a conversation that has that folder); any other
 * folder holds nothing to replay. The line names the folder and never anything stored in it.
 * Reads only whether those files and that folder are there.
 */
export async function refuseUnreplayable(folder: string): Promise<never> {
  if (await has({ folder, name: RUN_FILES.meta })) {
    throw new ReplayNotFoundError({
      wanted: folder,
      message: `${folder} is a run saved before the channel recording (no channels.jsonl): it cannot be replayed any more`,
    });
  }

  if (await has({ folder, name: INDEX_FILE })) {
    if (await has({ folder, name: CHANNELS_FOLDER, directory: true })) {
      throw new ReplayNotFoundError({
        wanted: folder,
        message: `${folder} has an empty channels folder: remove it, then migrate with: sheavly conversations migrate`,
      });
    }

    throw new ReplayNotFoundError({
      wanted: folder,
      message: `${folder} has no channels: it is stored in an older form. Migrate it with: sheavly conversations migrate`,
    });
  }

  throw new ReplayNotFoundError({
    wanted: folder,
    message: `Nothing to replay in ${folder}: expected a conversation's channels/ folder or a run's channels.jsonl`,
  });
}
