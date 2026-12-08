import { FORMAT_VERSION } from '@sheavly/storage/conversation-format/format-steps.helper';
import { readFormatVersion } from '@sheavly/storage/conversation-format/format-version.helper';
import { StorageFileError } from '@sheavly/storage/errors/storage.errors';
import { ReplayNotFoundError } from '../errors/replay.errors.js';

/**
 * Throws `ReplayNotFoundError`, with one line, for a conversation folder whose `format.json` says
 * a version newer than this program reads: replay draws channels in the forms it knows, and a newer
 * form may hold what it would draw wrongly. It reads that one small file and writes nothing; a
 * folder with no version file (a run, or a conversation of the form before versions) and one whose
 * version file cannot be read are replayed as they are, since replay changes nothing either way.
 * The line names the folder and the two versions, never anything stored in it.
 */
export async function refuseNewerForm(folder: string): Promise<void> {
  let version: number | undefined;

  try {
    version = await readFormatVersion({ folder });
  } catch (caughtError) {
    // An unreadable version file is a problem for the program that writes conversations: replay is
    // read only, and what it draws does not depend on the file.
    if (!(caughtError instanceof StorageFileError)) throw caughtError;

    return;
  }

  if (version === undefined || version <= FORMAT_VERSION) return;

  throw new ReplayNotFoundError({
    wanted: folder,
    message: `${folder} is stored in format ${String(version)}, newer than the format ${String(FORMAT_VERSION)} this program reads: update the program to replay it`,
  });
}
