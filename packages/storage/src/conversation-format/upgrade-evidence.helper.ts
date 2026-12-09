import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { errorCode } from '@sheavly/runtime/errors/errors.utils';
import {
  CHANNEL_LOG_SUFFIX,
  CHANNELS_FOLDER,
} from '../conversation-store/conversation-store.constants.js';
import { asStoreError } from '../conversation-store/conversation-store.utils.js';
import { UPGRADE_EVIDENCE_FILES } from './format-chain.constants.js';

/**
 * What a repair of the conversation in `folder` would change: the size and modification time of
 * each file a step reads (`UPGRADE_EVIDENCE_FILES`), `none` for one that is not there, and the
 * channel logs (`channelEvidence`). One `stat` each and nothing is read, so it is cheap to take at
 * every access. Rejects with a `StoreError` for a file that cannot be examined for another reason
 * than being absent.
 */
export async function readUpgradeEvidence(folder: string): Promise<string> {
  const found = await Promise.all(
    UPGRADE_EVIDENCE_FILES.map(
      async (name) => `${name}:${await fingerprintOf(path.join(folder, name))}`,
    ),
  );

  return [...found, `${CHANNELS_FOLDER}:${await channelEvidence(folder)}`].join('|');
}

/**
 * The channel logs of `folder` (the names that end in `CHANNEL_LOG_SUFFIX`), sorted, each with its
 * size and modification time. The folder's own time is not part of it and neither is any other
 * name: a step that writes a temporary log beside the channels and removes it (the replacement's
 * `<channel>.replace`, which does not end in `.jsonl`) moves the folder's time without changing a
 * channel, and a failed step would never be remembered. A log added or removed changes the list.
 */
async function channelEvidence(folder: string): Promise<string> {
  const directory = path.join(folder, CHANNELS_FOLDER);
  let names: string[];

  try {
    names = await readdir(directory);
  } catch (caughtError) {
    const code = errorCode(caughtError);

    if (code === 'ENOENT') return 'none';

    // A folder that cannot be listed (a file, no permission) is evidence of its own, not a refusal: the step that asks for the listing says what it does with it.
    if (code === 'ENOTDIR' || code === 'EACCES' || code === 'EPERM') return `unlistable:${code}`;

    throw asStoreError(caughtError);
  }

  const logs = names.filter((name) => name.endsWith(CHANNEL_LOG_SUFFIX)).toSorted();
  const stats = await Promise.all(
    logs.map(async (name) => `${name}=${await fingerprintOf(path.join(directory, name))}`),
  );

  return stats.join(',');
}

async function fingerprintOf(file: string): Promise<string> {
  try {
    const { size, mtimeMs } = await stat(file);

    return `${String(size)}:${String(Math.trunc(mtimeMs))}`;
  } catch (caughtError) {
    if (errorCode(caughtError) === 'ENOENT') return 'none';
    throw asStoreError(caughtError);
  }
}
