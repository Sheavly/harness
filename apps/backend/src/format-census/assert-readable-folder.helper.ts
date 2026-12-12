import { constants } from 'node:fs';
import { access, readdir } from 'node:fs/promises';
import type { Dirent } from 'node:fs';
import path from 'node:path';
import { AGENTS_NAME, CHANNELS_NAME } from './format-census.constants.js';
import { UnreadableEvidenceError } from './format-census.errors.js';

/** Throws the reason `entry` is not a thing to read as it is, or nothing for a regular file or a folder. */
function assertPlain(entry: Dirent): void {
  if (entry.isSymbolicLink()) throw new UnreadableEvidenceError('SYMLINK');

  if (!entry.isFile() && !entry.isDirectory()) throw new UnreadableEvidenceError('NOT_REGULAR');
}

/** Checks the files of folder `folder` (and a link or a special file among them) and that each can be opened for reading. */
async function assertFolderFiles(folder: string): Promise<void> {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    assertPlain(entry);

    if (entry.isFile()) await access(path.join(folder, entry.name), constants.R_OK);
  }
}

/**
 * Throws an `UnreadableEvidenceError` unless conversation folder `folder` can be read as it is,
 * before any step's check or any read of its files, which follow links and would never end on a
 * pipe or a device: no entry of the folder, of its `channels` or of its `agents` is a link or a
 * file that is not a regular one, `channels` and `agents` are folders when they are there, and every
 * file can be opened for reading. A listing or an `access` that fails throws its own error, which
 * has the OS code. Reads no file and writes nothing.
 */
export async function assertReadableFolder(folder: string): Promise<void> {
  const entries = await readdir(folder, { withFileTypes: true });

  for (const entry of entries) {
    assertPlain(entry);

    if (entry.isFile()) {
      if (entry.name === CHANNELS_NAME || entry.name === AGENTS_NAME) {
        throw new UnreadableEvidenceError('NOT_DIRECTORY');
      }

      await access(path.join(folder, entry.name), constants.R_OK);
    }

    if (entry.isDirectory() && (entry.name === CHANNELS_NAME || entry.name === AGENTS_NAME)) {
      await assertFolderFiles(path.join(folder, entry.name));
    }
  }
}
