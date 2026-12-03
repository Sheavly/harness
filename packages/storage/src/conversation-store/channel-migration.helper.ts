import type { Stats } from 'node:fs';
import { lstat, stat } from 'node:fs/promises';
import { channelNameSchema } from '@sheavly/protocol/channel/channel.validator';
import { isMissingPath } from '@sheavly/runtime/errors/errors.utils';
import { StorageFileError } from '../errors/storage.errors.js';
import { readJsonFile, removeTextFile, replaceFile } from '../json-file/json-file.helper.js';
import { readFolderEntries } from '../listing/listing.helper.js';
import { namedPath } from '../safe-path/safe-path.helper.js';
import type { ChannelPaths } from './channel-migration.types.js';
import { channelMigrationMarkerSchema } from './channel-migration.validator.js';
import {
  CHANNEL_FULL_SUFFIX,
  CHANNEL_INDEX_SUFFIX,
  CHANNEL_LOG_SUFFIX,
  CHANNEL_TEMP_SUFFIX,
  MAX_MARKER_BYTES,
} from './conversation-store.constants.js';

/**
 * Where `channel`'s files are, `channels` and `originals` being the two folders. Every name is
 * made by `namedPath`, so a channel that is not a node id or `tree` never becomes a path.
 */
export function channelPaths(params: {
  channels: string;
  originals: string;
  channel: string;
}): ChannelPaths {
  const { channels, originals, channel } = params;
  const named = (folder: string, extension: string) =>
    namedPath({ folder, name: channel, extension, shape: channelNameSchema });

  return {
    live: named(channels, CHANNEL_LOG_SUFFIX),
    temp: named(channels, CHANNEL_TEMP_SUFFIX),
    original: named(originals, CHANNEL_LOG_SUFFIX),
    index: named(channels, CHANNEL_INDEX_SUFFIX),
    full: named(channels, CHANNEL_FULL_SUFFIX),
  };
}

/**
 * The channels `folder` holds: a regular file `<channel>.jsonl` whose name is a node id or `tree`.
 * Anything else in it is not a log the store made. A folder that is not there holds none.
 */
export async function channelNamesIn(folder: string): Promise<string[]> {
  return (await readFolderEntries(folder))
    .filter((entry) => entry.isFile() && entry.name.endsWith(CHANNEL_LOG_SUFFIX))
    .map((entry) => entry.name.slice(0, -CHANNEL_LOG_SUFFIX.length))
    .filter((name) => channelNameSchema.safeParse(name).success);
}

/** Whether `file` is there and is a regular file: a link or a folder is not a log the store made. */
export async function isRegularFile(file: string): Promise<boolean> {
  try {
    return (await lstat(file)).isFile();
  } catch (caughtError) {
    if (isMissingPath(caughtError)) return false;
    throw new StorageFileError({ file, cause: caughtError });
  }
}

/** The permission bits of `file`, to give them to the log that takes its place. */
export async function modeOf(file: string): Promise<number> {
  try {
    return (await stat(file)).mode & 0o777;
  } catch (caughtError) {
    throw new StorageFileError({ file, cause: caughtError });
  }
}

/** Renames `from` to `to`, which is a `StorageFileError` naming `to` when the disk refuses. */
export async function moveFile(params: { from: string; to: string }): Promise<void> {
  try {
    await replaceFile(params);
  } catch (caughtError) {
    throw new StorageFileError({ file: params.to, cause: caughtError });
  }
}

/** Why a file with these `Stats` is not read, or undefined when it is a regular file of a size to read. */
function readRefusal(params: { found: Stats; maxBytes: number }): string | undefined {
  const { found, maxBytes } = params;

  if (!found.isFile()) return 'it is not a regular file, so it is not read and is left as it is';

  return found.size > maxBytes
    ? `it is over ${String(maxBytes)} bytes, so it is not read and is left as it is`
    : undefined;
}

/**
 * Throws a `StorageFileError` when `file` (the marker, the unreadable record, a legacy history) is
 * there and is not a regular file (a link, a pipe, a device) or is over `maxBytes`. The file is
 * only looked at: never read, followed or removed, and the message holds none of it.
 */
export async function assertReadableFile(params: {
  file: string;
  maxBytes: number;
}): Promise<void> {
  const { file, maxBytes } = params;
  let found: Stats;

  try {
    found = await lstat(file);
  } catch (caughtError) {
    if (isMissingPath(caughtError)) return;
    throw new StorageFileError({ file, cause: caughtError });
  }

  const reason = readRefusal({ found, maxBytes });

  if (reason !== undefined) throw new StorageFileError({ file, cause: undefined, reason });
}

/**
 * The channels the marker in `file` names, or `undefined` when there is none: no replacement was
 * cut short. A marker that is not a regular file, or is too big, is a `StorageFileError` and is
 * left alone. One that cannot be used (empty, because a process stopped between creating it and
 * writing it, not valid, or not a list of unique node ids) is a `StorageFileError`, except when the
 * `originals` folder is absent or empty: the marker is made before any original is moved, so then
 * nothing was moved, the marker is removed and there is none. Otherwise no decision about the data
 * is guessed.
 */
export async function readMigrationMarker(params: {
  file: string;
  originals: string;
}): Promise<readonly string[] | undefined> {
  const { file, originals } = params;

  await assertReadableFile({ file, maxBytes: MAX_MARKER_BYTES });

  try {
    const marker = await readJsonFile({
      file,
      schema: channelMigrationMarkerSchema,
      holdsSecrets: true,
    });

    return marker?.channels;
  } catch (caughtError) {
    if (!(caughtError instanceof StorageFileError)) throw caughtError;

    if ((await readFolderEntries(originals)).length > 0) throw caughtError;

    await removeTextFile({ file });

    return undefined;
  }
}

/**
 * The file that holds `channel`'s original log, or `undefined` when none does. It is the kept one
 * when there is one (it is only ever made by moving the original there), else the live one while a
 * replacement of the channel is unfinished (`replacing`), since the live log has not been touched
 * until its original is kept. Outside a replacement, a live log is the channel's own, not an
 * original.
 */
export async function originalFile(params: {
  paths: ChannelPaths;
  replacing: boolean;
}): Promise<string | undefined> {
  const { paths, replacing } = params;

  if (await isRegularFile(paths.original)) return paths.original;

  return replacing && (await isRegularFile(paths.live)) ? paths.live : undefined;
}
