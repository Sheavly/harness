import { lstat } from 'node:fs/promises';
import type { ChannelStat, UnreadableRecord } from '@sheavly/core/store/store.types';
import { channelNameSchema } from '@sheavly/protocol/channel/channel.validator';
import { isMissingPath } from '@sheavly/runtime/errors/errors.utils';
import { StorageFileError } from '../errors/storage.errors.js';
import { readJsonFile, removeTextFile } from '../json-file/json-file.helper.js';
import { createFileOnce, syncFolder } from '../jsonl-file/new-file.helper.js';
import { namedPath } from '../safe-path/safe-path.helper.js';
import { assertReadableFile, channelNamesIn, moveFile } from './channel-migration.helper.js';
import { channelUnreadableSchema } from './channel-unreadable.validator.js';
import {
  CHANNEL_LOG_SUFFIX,
  CHANNEL_TEMP_SUFFIX,
  MAX_MARKER_BYTES,
  MAX_MARKER_CHANNELS,
  STAT_CONCURRENCY,
} from './conversation-store.constants.js';

/**
 * One stat per channel log in `folder` (the conversation's channels folder): a regular file
 * `<channel>.jsonl`. Nothing is read. A log that goes between the listing and its stat is not
 * listed: it is gone. At most `STAT_CONCURRENCY` are stat'ed at once, and the result keeps the
 * order of the listing.
 */
export async function statChannelFiles(folder: string): Promise<ChannelStat[]> {
  const names = await channelNamesIn(folder);
  const stats: ChannelStat[] = [];

  for (let start = 0; start < names.length; start += STAT_CONCURRENCY) {
    const batch = await Promise.all(
      names
        .slice(start, start + STAT_CONCURRENCY)
        .map((channel) => statChannelFile({ folder, channel })),
    );

    for (const stat of batch) if (stat) stats.push(stat);
  }

  return stats;
}

/** The stat of one channel's log, or `undefined` when it is gone or is not a regular file. */
async function statChannelFile(params: {
  folder: string;
  channel: string;
}): Promise<ChannelStat | undefined> {
  const { folder, channel } = params;
  const file = namedPath({
    folder,
    name: channel,
    extension: CHANNEL_LOG_SUFFIX,
    shape: channelNameSchema,
  });

  try {
    const found = await lstat(file);

    return found.isFile() ? { channel, size: found.size, mtimeMs: found.mtimeMs } : undefined;
  } catch (caughtError) {
    if (isMissingPath(caughtError)) return undefined;
    throw new StorageFileError({ file, cause: caughtError });
  }
}

/**
 * The record in `file`, or `undefined` when there is none or it cannot be used: a file that is
 * damaged, not valid, over the size of a marker, not a regular file or not readable is as good as
 * none (it is never followed, read whole or removed), so the caller reads the channels and finds
 * out, and a later write replaces it.
 */
export async function readUnreadableRecord(file: string): Promise<UnreadableRecord | undefined> {
  try {
    await assertReadableFile({ file, maxBytes: MAX_MARKER_BYTES });

    const stored = await readJsonFile({
      file,
      schema: channelUnreadableSchema,
      holdsSecrets: true,
    });

    if (!stored) return undefined;

    const { revision, channels } = stored;

    return stored.failure
      ? { revision, channels, failure: stored.failure }
      : { revision, channels };
  } catch (caughtError) {
    // A hint that cannot be read fails open: the dry read runs. Anything but a file problem is a bug.
    if (caughtError instanceof StorageFileError) return undefined;
    throw caughtError;
  }
}

/**
 * Keeps `record` in `file`, in the conversation's `folder`: written to a temporary file beside it,
 * made durable, renamed into place and the folder synced, so a cut leaves the old record or the new
 * one and never part of one. A record with no channels and no failure removes the file, and so
 * does one that lists more than `max` channels (in either list): it is more than a marker may name,
 * so none is kept and the channels are read at the next open. A write that fails is not reported
 * and does not throw: the record is a hint nothing depends on, the store has no problem channel
 * for a conversation, and a message about it would name a file.
 */
export async function keepUnreadableRecord(params: {
  file: string;
  folder: string;
  record: UnreadableRecord;
  max?: number;
}): Promise<void> {
  const { file, folder, record, max = MAX_MARKER_CHANNELS } = params;
  const temp = `${file}${CHANNEL_TEMP_SUFFIX}`;
  const empty = record.channels.length === 0 && record.failure === undefined;
  const tooLong = record.channels.length > max || (record.failure?.sizes.length ?? 0) > max;

  try {
    if (empty || tooLong) {
      await removeTextFile({ file });
      await syncFolder(folder);

      return;
    }

    const text = `${JSON.stringify(channelUnreadableSchema.parse({ version: 1, ...record }))}\n`;

    // One left by a write that was cut short is not ours to append to.
    await removeTextFile({ file: temp });
    await createFileOnce({ file: temp, text });
    await moveFile({ from: temp, to: file });
    await syncFolder(folder);
  } catch (caughtError) {
    // Best effort, see above. A record the validator refuses is the caller's bug, so it is not hidden.
    if (!(caughtError instanceof StorageFileError)) throw caughtError;

    await discardTemp(temp);
  }
}

/** Removes the temporary file of a write that failed; if that fails too, the next write removes it. */
async function discardTemp(temp: string): Promise<void> {
  try {
    await removeTextFile({ file: temp });
  } catch (caughtError) {
    if (!(caughtError instanceof StorageFileError)) throw caughtError;
  }
}
