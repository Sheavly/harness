import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { errorCode } from '@sheavly/runtime/errors/errors.utils';
import {
  AGENT_HISTORY_LOG_SUFFIX,
  AGENTS_FOLDER,
  CHANNEL_LOG_SUFFIX,
  CHANNELS_FOLDER,
} from '../conversation-store/conversation-store.constants.js';
import { asStoreError } from '../conversation-store/conversation-store.utils.js';
import { MAX_EVIDENCE_AGENT_HISTORIES, UPGRADE_EVIDENCE_FILES } from './format-chain.constants.js';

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

  return [
    ...found,
    `${CHANNELS_FOLDER}:${await logsEvidence({ directory: path.join(folder, CHANNELS_FOLDER), suffix: CHANNEL_LOG_SUFFIX })}`,
    `${AGENTS_FOLDER}:${await logsEvidence({ directory: path.join(folder, AGENTS_FOLDER), suffix: AGENT_HISTORY_LOG_SUFFIX, limit: MAX_EVIDENCE_AGENT_HISTORIES })}`,
  ].join('|');
}

/**
 * The logs of `directory` (the names that end in `suffix`), sorted, each with its size and
 * modification time; with a `limit`, the first that many and the number left out. The folder's own
 * time is not part of it and neither is any other name: a step that writes a temporary log beside
 * the logs and removes it (the replacement's `<log>.replace`, which does not end in the suffix)
 * moves the folder's time without changing a log, and a failed step would never be remembered. A log
 * added or removed changes the list, and so does a backup kept beside a history: it does not end
 * in the suffix, so it does not.
 */
async function logsEvidence(params: {
  directory: string;
  suffix: string;
  limit?: number;
}): Promise<string> {
  const { directory, suffix, limit = Infinity } = params;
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

  const logs = names.filter((name) => name.endsWith(suffix)).toSorted();
  const stats = await Promise.all(
    logs
      .slice(0, limit)
      .map(async (name) => `${name}=${await fingerprintOf(path.join(directory, name))}`),
  );

  return logs.length > limit
    ? `${stats.join(',')},+${String(logs.length - limit)}`
    : stats.join(',');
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
