import { lstat, readdir } from 'node:fs/promises';
import path from 'node:path';
import { StoreError } from '@sheavly/core/errors/store.errors';
import type { ChannelEntry, ChannelLimits, NewChannel } from '@sheavly/core/store/store.types';
import { assertNewChannels, checkedChannelEntries } from '@sheavly/core/store/store.utils';
import { channelNameSchema } from '@sheavly/protocol/channel/channel.validator';
import { isMissingPath } from '@sheavly/runtime/errors/errors.utils';
import { StorageFileError } from '../errors/storage.errors.js';
import { PRIVATE_FILE_MODE } from '../json-file/json-file.constants.js';
import { readJsonLines } from '../jsonl-file/jsonl-file.helper.js';
import {
  makePrivateFolder,
  removeEmptyFolder,
  linkFileOnce,
  syncFolder,
  writeNewJsonLog,
} from '../jsonl-file/new-file.helper.js';
import { removeStagingFolder } from '../jsonl-file/staging-folder.helper.js';
import { namedPath } from '../safe-path/safe-path.helper.js';
import { storedChannelEntrySchema } from './channel-entry.validator.js';
import { isRegularFile, moveFile } from './channel-migration.helper.js';
import { statChannelFiles } from './channel-unreadable.helper.js';
import type { ChannelSetStepHook, StagedChannel } from './channel-set.types.js';
import {
  CHANNEL_ADDING_FOLDER,
  CHANNEL_LOG_SUFFIX,
  CHANNEL_STAGING_FOLDER,
  CHANNELS_FOLDER,
} from './conversation-store.constants.js';

/**
 * Creates the channels of the conversation in `folder` from `channels`, all or none: see
 * `ConversationStore.createChannels` for the contract. Every log is written to
 * `channels.importing/<channel>.jsonl` (private files in a private folder, each made new and
 * synced), read back and compared with what its entries said they were (the count and the last
 * cursor), and only then is the staging folder renamed to `channels`: that one rename is the commit
 * point, so a reader sees no channels or all of them. A staging folder left by a run that died is
 * removed unread before anything is written, and one this run made is removed on any failure before
 * the rename, which is rethrown. After the rename the set is never removed: if the folder sync that
 * follows fails, that is rethrown as `failed` and `channels` stays.
 *
 * No `.idx` file is written: it is a cache that the first process to read a channel rebuilds.
 * Entries are taken from each iterable one at a time and written in blocks, so nothing is held
 * whole. An error that is not the store's own (an iterable that throws, the disk) is rethrown as a
 * `StoreError` that names the channel and never holds what the error said, which may be content or
 * a path; the original is its `cause`.
 */
export async function createChannelSet(params: {
  folder: string;
  channels: readonly NewChannel[];
  limits: ChannelLimits;
  step?: ChannelSetStepHook | undefined;
}): Promise<{ created: boolean }> {
  const { folder, channels, limits, step } = params;
  const channelsFolder = path.join(folder, CHANNELS_FOLDER);
  const staging = path.join(folder, CHANNEL_STAGING_FOLDER);

  assertNewChannels({ channels, limits });

  if (await holdsChannels(channelsFolder)) return { created: false };

  await removeStaging(staging);

  try {
    await makePrivateFolder(staging);

    const staged = await writeStagedChannels({ staging, channels, limits, step });

    await step?.({ step: 'verify', channel: undefined });
    await verifyStaged(staged);
    await syncFolder(staging);
    await step?.({ step: 'commit', channel: undefined });
    await moveFile({ from: staging, to: channelsFolder });
  } catch (caughtError) {
    await removeFailedStaging({ staging, error: caughtError });
    throw setFailure({ error: caughtError, what: 'The new channel set could not be put in place' });
  }

  await syncAfterCommit({ folder, step });

  return { created: true };
}

/**
 * Adds `channel` to the conversation in `folder`, which may hold others, unless it has a log
 * already: see `ConversationStore.addChannel` for the contract. The log is staged and read back as
 * a set of one is (`channels.adding/<channel>.jsonl`, the add's own folder, so a set's staging is
 * never cleared by it), and only then is that file linked into `channels/`: the one link is the
 * commit point, so a reader sees no log or the whole of it. It fails when the log exists by then (a
 * second process made it after the first look), and that is `created: false` like the first look,
 * with the other's file untouched. The channels already there are only listed and stat'ed, never
 * read or changed, and what room they leave is what the new log may use. A failure before the link
 * removes the staging folder and is rethrown; after it the log stays.
 */
export async function addChannelLog(params: {
  folder: string;
  channel: NewChannel;
  limits: ChannelLimits;
  step?: ChannelSetStepHook | undefined;
}): Promise<{ created: boolean }> {
  const { folder, channel, limits, step } = params;
  const channelsFolder = path.join(folder, CHANNELS_FOLDER);
  const staging = path.join(folder, CHANNEL_ADDING_FOLDER);
  const live = namedPath({
    folder: channelsFolder,
    name: channel.channel,
    extension: CHANNEL_LOG_SUFFIX,
    shape: channelNameSchema,
  });

  assertNewChannels({ channels: [channel], limits });

  if (await isRegularFile(live)) return { created: false };

  const held = await statChannelFiles(channelsFolder);

  if (held.length >= limits.conversationChannels) {
    throw new StoreError({
      reason: 'quota',
      message: `Channel ${channel.channel} would be one channel too many for its conversation`,
    });
  }

  await removeStaging(staging);

  let placed: boolean;

  try {
    await makePrivateFolder(staging);

    const room = { ...limits, conversationBytes: limits.conversationBytes - bytesOf(held) };
    const staged = await writeStagedChannels({ staging, channels: [channel], limits: room, step });

    await step?.({ step: 'verify', channel: undefined });
    await verifyStaged(staged);
    await syncFolder(staging);
    await makePrivateFolder(channelsFolder);
    await step?.({ step: 'commit', channel: undefined });
    // Linked, never renamed over: a log another process made since the check above is not ours to replace.
    placed = await linkFileOnce({ from: staged[0]?.file ?? live, to: live });
  } catch (caughtError) {
    await removeFailedStaging({ staging, error: caughtError });
    throw setFailure({ error: caughtError, what: 'The new channel could not be put in place' });
  }

  await removeStaging(staging);

  if (!placed) return { created: false };

  await syncAfterCommit({ folder: channelsFolder, step });
  await syncAfterCommit({ folder, step: undefined });

  return { created: true };
}

const bytesOf = (stats: readonly { size: number }[]): number =>
  stats.reduce((sum, { size }) => sum + size, 0);

/**
 * Whether `channelsFolder` holds anything. A folder with nothing in it holds no channel, the same
 * as `channels()` says, so it is removed to make room for the new one; what is there and is not a
 * real folder (a file, a link) is refused, never moved over or through.
 */
async function holdsChannels(channelsFolder: string): Promise<boolean> {
  try {
    if (!(await lstat(channelsFolder)).isDirectory()) {
      throw new StoreError({
        reason: 'failed',
        message: 'The channels of this conversation are not a real folder, so none are created',
      });
    }

    if ((await readdir(channelsFolder)).length > 0) return true;

    await removeEmptyFolder(channelsFolder);

    return false;
  } catch (caughtError) {
    if (isMissingPath(caughtError)) return false;

    throw setFailure({
      error: caughtError,
      what: 'The channels of this conversation could not be looked at',
    });
  }
}

/** Removes `staging`, whatever is in it; a link is removed as the link only. Nothing there is fine. */
async function removeStaging(staging: string): Promise<void> {
  try {
    await removeStagingFolder(staging);
  } catch (caughtError) {
    throw setFailure({
      error: caughtError,
      what: 'A channel set left behind could not be cleared',
    });
  }
}

/** Writes every channel to `staging`, one after the other, within what the conversation may hold. */
async function writeStagedChannels(params: {
  staging: string;
  channels: readonly NewChannel[];
  limits: ChannelLimits;
  step: ChannelSetStepHook | undefined;
}): Promise<StagedChannel[]> {
  const { staging, channels, limits, step } = params;
  const staged: StagedChannel[] = [];
  let total = 0;

  for (const { channel, entries } of channels) {
    await step?.({ step: 'write', channel });

    const file = namedPath({
      folder: staging,
      name: channel,
      extension: CHANNEL_LOG_SUFFIX,
      shape: channelNameSchema,
    });
    const seen = { count: 0, last: '' };
    const bytes = await writeChannel({
      file,
      channel,
      entries: counted({ entries: checkedChannelEntries({ channel, entries }), seen }),
      // What is left of the conversation's room is the least of the two, so one log cannot pass it.
      maxBytes: Math.min(limits.channelBytes, limits.conversationBytes - total),
    });

    total += bytes;
    staged.push({ channel, file, count: seen.count, last: seen.last, bytes });
  }

  return staged;
}

async function writeChannel(params: {
  file: string;
  channel: string;
  entries: AsyncIterable<ChannelEntry>;
  maxBytes: number;
}): Promise<number> {
  const { file, channel, entries, maxBytes } = params;

  try {
    return await writeNewJsonLog({ file, mode: PRIVATE_FILE_MODE, values: entries, maxBytes });
  } catch (caughtError) {
    throw setFailure({ error: caughtError, what: `Channel ${channel} could not be written` });
  }
}

/** Passes `entries` on as they come, noting how many there were and the cursor of the last. */
async function* counted(params: {
  entries: AsyncIterable<ChannelEntry>;
  seen: { count: number; last: string };
}): AsyncGenerator<ChannelEntry> {
  for await (const entry of params.entries) {
    params.seen.count += 1;
    params.seen.last = entry.cursor;
    yield entry;
  }
}

/** Reads each staged log back: it holds as many entries as were given, and ends at the cursor given. */
async function verifyStaged(staged: readonly StagedChannel[]): Promise<void> {
  for (const { channel, file, count, last } of staged) {
    let found = 0;
    let lastFound = '';

    try {
      for await (const entry of readJsonLines({ file, schema: storedChannelEntrySchema })) {
        found += 1;
        lastFound = entry.cursor;
      }
    } catch (caughtError) {
      throw setFailure({ error: caughtError, what: `Channel ${channel} could not be read back` });
    }

    if (found === count && lastFound === last) continue;

    throw new StoreError({
      reason: 'failed',
      message: `Channel ${channel} was written with ${String(found)} entries, ending at ${lastFound}, and was given ${String(count)}, ending at ${last}`,
    });
  }
}

/**
 * Syncs the conversation's folder after the rename. The set is committed by then and is never
 * removed: its files were synced before the rename, so a crash leaves no `channels` or all of it.
 * A failure here only means the rename's durability is unconfirmed; it is `failed`, the set stays,
 * and a second call answers `created: false`.
 */
async function syncAfterCommit(params: {
  folder: string;
  step: ChannelSetStepHook | undefined;
}): Promise<void> {
  try {
    await params.step?.({ step: 'sync', channel: undefined });
    await syncFolder(params.folder);
  } catch (caughtError) {
    throw setFailure({
      error: caughtError,
      what: 'The new channel set is in place, but it could not be confirmed as stored',
    });
  }
}

/**
 * Removes the staging folder a failed run made, before the rename. A cleanup that fails too is
 * reported with the error that came first.
 */
async function removeFailedStaging(params: { staging: string; error: unknown }): Promise<void> {
  const { staging, error } = params;

  try {
    await removeStagingFolder(staging);
  } catch (caughtError) {
    throw new AggregateError([error, caughtError], 'The channel set and its cleanup failed', {
      cause: caughtError,
    });
  }
}

/**
 * The `StoreError` for `error`: a `StoreError` already is one, and anything else is `failed` with
 * `what` as its message, which holds no path and nothing an entry held, and `error` as its cause.
 */
function setFailure(params: { error: unknown; what: string }): StoreError {
  const { error, what } = params;

  if (error instanceof StoreError) return error;

  return new StoreError({
    reason: 'failed',
    message: error instanceof StorageFileError ? `${what}: the disk refused it` : what,
    cause: error,
  });
}
