import { rm } from 'node:fs/promises';
import { StorageFileError } from '../errors/storage.errors.js';

/**
 * Removes `folder` and all it holds, and nothing is fine. It is for a staging folder the store made
 * itself under a name it chose, never a path from outside; a link is removed as the link only.
 * Throws a `StorageFileError` naming `folder`.
 */
export async function removeStagingFolder(folder: string): Promise<void> {
  try {
    await rm(folder, { recursive: true, force: true });
  } catch (caughtError) {
    throw new StorageFileError({ file: folder, cause: caughtError });
  }
}
