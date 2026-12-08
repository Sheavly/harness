import type { Dirent } from 'node:fs';
import path from 'node:path';
import { CHANNELS_FOLDER } from '../conversation-store/conversation-store.constants.js';
import { StorageFileError } from '../errors/storage.errors.js';
import { readFolderEntries } from '../listing/listing.helper.js';
import type { FormatEvidence, ReadFolder } from './format-upgrade.types.js';

/**
 * What conversation folder `folder` holds, by name, for the detector: its entries and the entries of
 * its `channels` folder as `channels/<name>`. Reads two listings and no file, writes nothing. A
 * listing that cannot be read (a `channels` that is a file, a folder that denies listing) counts as
 * holding nothing: the evidence only places a conversation that has no version file, so a listing
 * that fails must never refuse a conversation by itself; the worst it can do is make the detector
 * infer the lower version, which the steps' idempotence makes safe.
 */
export async function readFormatEvidence(params: {
  folder: string;
  readFolder?: ReadFolder;
}): Promise<FormatEvidence> {
  const { folder, readFolder = readFolderEntries } = params;
  const names = new Set<string>();

  for (const entry of await listOrNothing({ folder, readFolder })) names.add(entry.name);

  if (names.has(CHANNELS_FOLDER)) {
    const channels = path.join(folder, CHANNELS_FOLDER);

    for (const entry of await listOrNothing({ folder: channels, readFolder })) {
      names.add(`${CHANNELS_FOLDER}/${entry.name}`);
    }
  }

  return { names };
}

/** The listing of `folder`, or none when it fails as a file does; anything else is not expected. */
async function listOrNothing(params: {
  folder: string;
  readFolder: ReadFolder;
}): Promise<Dirent[]> {
  try {
    return await params.readFolder(params.folder);
  } catch (caughtError) {
    if (caughtError instanceof StorageFileError) return [];
    throw caughtError;
  }
}
