import { stat } from 'node:fs/promises';
import path from 'node:path';
import { errorCode } from '@sheavly/runtime/errors/errors.utils';
import { asStoreError } from '../conversation-store/conversation-store.utils.js';
import { UPGRADE_EVIDENCE_FILES } from './format-chain.constants.js';

/**
 * What a repair of the conversation in `folder` would change: the size and modification time of
 * each file a step reads (`UPGRADE_EVIDENCE_FILES`), `none` for one that is not there. One `stat`
 * each and nothing is read, so it is cheap to take at every access. Rejects with a `StoreError`
 * for a file that cannot be examined for another reason than being absent.
 */
export async function readUpgradeEvidence(folder: string): Promise<string> {
  const found = await Promise.all(
    UPGRADE_EVIDENCE_FILES.map(
      async (name) => `${name}:${await fingerprintOf(path.join(folder, name))}`,
    ),
  );

  return found.join('|');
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
