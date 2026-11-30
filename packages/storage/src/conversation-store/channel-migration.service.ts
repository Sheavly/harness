import path from 'node:path';
import { StoreError } from '@sheavly/core/errors/store.errors';
import type {
  ChannelEntry,
  ChannelLimits,
  ChannelMigrations,
  ChannelReplacement,
  ChannelStat,
  UnreadableRecord,
} from '@sheavly/core/store/store.types';
import {
  assertChannelName,
  assertChannelReplacements,
  checkedChannelEntries,
} from '@sheavly/core/store/store.utils';
import { removeTextFile } from '../json-file/json-file.helper.js';
import { readJsonLines } from '../jsonl-file/jsonl-file.helper.js';
import {
  createFileOnce,
  makePrivateFolder,
  removeEmptyFolder,
  syncFolder,
  writeNewJsonLog,
} from '../jsonl-file/new-file.helper.js';
import { storedChannelEntrySchema } from './channel-entry.validator.js';
import {
  channelNamesIn,
  channelPaths,
  isRegularFile,
  modeOf,
  moveFile,
  originalFile,
  readMigrationMarker,
} from './channel-migration.helper.js';
import type {
  ChannelFilesSwap,
  MigrationProgress,
  MigrationStep,
  MigrationStepHook,
} from './channel-migration.types.js';
import { channelMigrationMarkerSchema } from './channel-migration.validator.js';
import {
  keepUnreadableRecord,
  readUnreadableRecord,
  statChannelFiles,
} from './channel-unreadable.helper.js';
import {
  CHANNEL_MIGRATION_FILE,
  CHANNEL_ORIGINALS_FOLDER,
  CHANNEL_UNREADABLE_FILE,
  CHANNELS_FOLDER,
} from './conversation-store.constants.js';
import { asStoreError } from './conversation-store.utils.js';

/**
 * The replacement of some of one conversation's channel logs with new ones (`ChannelMigrations`):
 * every new log is written before one is put in place, then the logs are replaced one channel at a
 * time, and a run cut short is finished from the originals at the next open. Each new log is written to `channels/<channel>.replace` (not `*.jsonl`,
 * so the channel quota does not count it), checked as it is written with the rule an append is held
 * to, and made durable. Only when all of them are written is `channels.migrating.json` made (with
 * `wx`: a second attempt finds it), and then, one channel at a time, its original is moved into
 * `channels.before-items/` and its new log renamed to its place; the stale index and full marker
 * of each are removed, the folders synced, and the marker removed last.
 *
 * The original is moved before the new log is renamed, never after, because the rename would
 * destroy it. A cut at any step therefore leaves, for each channel, one of: the original live (not
 * moved), the original kept and no live log (moved, not renamed), or the original kept and the new
 * log live (renamed). In all three the original is the kept file if there is one and the live file
 * if not (`originalFile`), so a replacement run again reads the same entries, writes the new logs
 * again, skips the moves that are done and ends in the same state. A failure before the first move
 * removes what this attempt made (its temporary files, its marker, its folder) and leaves the
 * conversation exactly as it was; one after leaves the marker for the redo.
 *
 * Each channel's files are changed through `swap`, after the appends queued on it, and the channel
 * forgets what it kept of them (`ChannelFile`), so appends after the replacement are numbered from
 * the new log and the quota counts what is on disk (`recount`). The originals are not counted.
 * The replacement runs before the conversation's readers and writers exist, in the one process
 * that serves it: a rename is atomic, so a read sees a channel's old log or its new one, but a
 * read started during it may see some channels old and some new, and a channel between its two
 * renames as having no log.
 */
export class ChannelMigration implements ChannelMigrations {
  readonly #conversation: string;
  readonly #channels: string;
  readonly #originals: string;
  readonly #markerFile: string;
  readonly #unreadableFile: string;
  readonly #maxBytes: number;
  readonly #swap: ChannelFilesSwap;
  readonly #recount: () => Promise<void>;
  readonly #hook: MigrationStepHook | undefined;

  /** `folder` is the conversation's own folder. `step` is for a test to fail a step, and no store gives one. */
  constructor(params: {
    folder: string;
    limits: ChannelLimits;
    swap: ChannelFilesSwap;
    recount: () => Promise<void>;
    step?: MigrationStepHook;
  }) {
    this.#conversation = params.folder;
    this.#channels = path.join(params.folder, CHANNELS_FOLDER);
    this.#originals = path.join(params.folder, CHANNEL_ORIGINALS_FOLDER);
    this.#markerFile = path.join(params.folder, CHANNEL_MIGRATION_FILE);
    this.#unreadableFile = path.join(params.folder, CHANNEL_UNREADABLE_FILE);
    this.#maxBytes = params.limits.channelBytes;
    this.#swap = params.swap;
    this.#recount = params.recount;
    this.#hook = params.step;
  }

  async unfinished(): Promise<boolean> {
    try {
      return (await this.#marker()) !== undefined;
    } catch (caughtError) {
      throw asStoreError(caughtError);
    }
  }

  async pending(): Promise<string[]> {
    try {
      return [...((await this.#marker()) ?? [])];
    } catch (caughtError) {
      throw asStoreError(caughtError);
    }
  }

  async originals(): Promise<string[]> {
    try {
      const marker = await this.#marker();

      return [...new Set([...(marker ?? []), ...(await this.#keptNames())])];
    } catch (caughtError) {
      throw asStoreError(caughtError);
    }
  }

  async *readOriginal(channel: string): AsyncGenerator<ChannelEntry> {
    assertChannelName(channel);

    try {
      const marker = await this.#marker();
      const file = await originalFile({
        paths: this.#pathsOf(channel),
        replacing: marker?.includes(channel) ?? false,
      });

      if (file === undefined) {
        throw new StoreError({
          reason: 'failed',
          message: `Channel ${channel} has no original log held`,
        });
      }

      yield* readJsonLines({ file, schema: storedChannelEntrySchema });
    } catch (caughtError) {
      throw asStoreError(caughtError);
    }
  }

  async replace(params: { channels: readonly ChannelReplacement[] }): Promise<void> {
    try {
      await this.#replace(params.channels);
    } catch (caughtError) {
      throw asStoreError(caughtError);
    }
  }

  async statChannels(): Promise<ChannelStat[]> {
    try {
      return await statChannelFiles(this.#channels);
    } catch (caughtError) {
      throw asStoreError(caughtError);
    }
  }

  async unreadable(): Promise<UnreadableRecord | undefined> {
    return readUnreadableRecord(this.#unreadableFile);
  }

  async noteUnreadable(record: UnreadableRecord): Promise<void> {
    await keepUnreadableRecord({
      file: this.#unreadableFile,
      folder: this.#conversation,
      record,
    });
  }

  async #replace(channels: readonly ChannelReplacement[]): Promise<void> {
    assertChannelReplacements(channels);

    const names = channels.map((each) => each.channel);
    const marker = await this.#marker();

    if (marker) this.#assertSameChannels({ begun: marker, names });
    else await this.#assertReplaceable(names);

    const progress: MigrationProgress = { moved: false, madeOriginals: false };
    let madeMarker = false;

    try {
      await this.#writeNewLogs(channels);

      if (!marker) {
        await this.#at({ step: 'marker' });
        await createFileOnce({ file: this.#markerFile, text: markerText(names) });
        madeMarker = true;
        await syncFolder(this.#conversation);
      }

      for (const channel of names) await this.#putInPlace({ channel, progress });

      for (const channel of names) await this.#removeStale(channel);

      await this.#finish();
    } catch (caughtError) {
      // From the first move on, the marker is what makes the redo possible, so it stays.
      if (!progress.moved) await this.#undo({ names, madeMarker, progress, error: caughtError });
      throw caughtError;
    }

    await this.#recount();
  }

  /** A replacement found unfinished is redone for the channels it began with, no others. */
  #assertSameChannels(params: { begun: readonly string[]; names: readonly string[] }): void {
    const { begun, names } = params;

    if (names.length === begun.length && names.every((name) => begun.includes(name))) return;

    throw new StoreError({
      reason: 'failed',
      message: `An unfinished replacement of the channels of this conversation names ${begun.join(', ')}; it is run again for those and no others`,
    });
  }

  /** Every channel has a log to replace and no kept original that it would destroy. */
  async #assertReplaceable(names: readonly string[]): Promise<void> {
    for (const channel of names) {
      const paths = this.#pathsOf(channel);

      if (!(await isRegularFile(paths.live))) {
        throw new StoreError({
          reason: 'failed',
          message: `Channel ${channel} has no log to replace`,
        });
      }

      if (await isRegularFile(paths.original)) {
        throw new StoreError({
          reason: 'failed',
          message: `Channel ${channel} was already replaced: its original is kept, and its log is the new one`,
        });
      }
    }
  }

  /** Writes every new log to its temporary file, with the modes of the log it replaces, then syncs the folder. */
  async #writeNewLogs(channels: readonly ChannelReplacement[]): Promise<void> {
    for (const { channel, entries } of channels) {
      await this.#at({ step: 'write_temp', channel });

      const paths = this.#pathsOf(channel);

      // A temporary file of an attempt that was cut short is not ours to append to.
      await removeTextFile({ file: paths.temp });

      const source = await originalFile({ paths, replacing: true });

      if (source === undefined) {
        throw new StoreError({
          reason: 'failed',
          message: `Channel ${channel} has no log to replace`,
        });
      }

      await writeNewJsonLog({
        file: paths.temp,
        mode: await modeOf(source),
        values: checkedChannelEntries({ channel, entries }),
        maxBytes: this.#maxBytes,
      });
    }

    await syncFolder(this.#channels);
  }

  /** Keeps `channel`'s original (unless it is kept already) and renames its new log to its place. */
  async #putInPlace(params: { channel: string; progress: MigrationProgress }): Promise<void> {
    const { channel, progress } = params;

    await this.#swap({
      channel,
      change: async () => {
        const paths = this.#pathsOf(channel);

        // Kept already: an earlier attempt moved it, and the live log, if there is one, is not it.
        if (!(await isRegularFile(paths.original))) {
          if (await makePrivateFolder(this.#originals)) progress.madeOriginals = true;

          await this.#at({ step: 'move_original', channel });
          await moveFile({ from: paths.live, to: paths.original });
          progress.moved = true;
        }

        await this.#at({ step: 'rename_temp', channel });
        await moveFile({ from: paths.temp, to: paths.live });
      },
    });
  }

  /** The new log is not the old one's: what the old left beside it (its index, its full marker) is wrong for it. */
  async #removeStale(channel: string): Promise<void> {
    await this.#swap({
      channel,
      change: async () => {
        const paths = this.#pathsOf(channel);

        await this.#at({ step: 'remove_index', channel });
        await removeTextFile({ file: paths.index });
        await removeTextFile({ file: paths.full });
      },
    });
  }

  /** Makes the changes durable, then removes the marker, last: a cut before it is redone. */
  async #finish(): Promise<void> {
    await syncFolder(this.#channels);
    await syncFolder(this.#originals);
    await syncFolder(this.#conversation);
    await this.#at({ step: 'remove_marker' });
    await removeTextFile({ file: this.#markerFile });
    await syncFolder(this.#conversation);
  }

  /** Takes back what a replacement that failed before its first move made; the original error is kept. */
  async #undo(params: {
    names: readonly string[];
    madeMarker: boolean;
    progress: MigrationProgress;
    error: unknown;
  }): Promise<void> {
    const { names, madeMarker, progress, error } = params;

    try {
      for (const channel of names) await removeTextFile({ file: this.#pathsOf(channel).temp });

      if (madeMarker) await removeTextFile({ file: this.#markerFile });

      if (progress.madeOriginals) await removeEmptyFolder(this.#originals);
    } catch (caughtError) {
      throw new AggregateError([error, caughtError], 'The replacement and its cleanup failed', {
        cause: caughtError,
      });
    }
  }

  /** The channels the marker names, or none; an unusable marker with no original moved is removed. */
  async #marker(): Promise<readonly string[] | undefined> {
    return readMigrationMarker({ file: this.#markerFile, originals: this.#originals });
  }

  /** The channels whose original is kept: `channels.before-items/<channel>.jsonl`, a regular file. */
  async #keptNames(): Promise<string[]> {
    return channelNamesIn(this.#originals);
  }

  #pathsOf(channel: string) {
    return channelPaths({ channels: this.#channels, originals: this.#originals, channel });
  }

  async #at(params: { step: MigrationStep; channel?: string | undefined }): Promise<void> {
    await this.#hook?.({ step: params.step, channel: params.channel });
  }
}

function markerText(channels: readonly string[]): string {
  return `${JSON.stringify(channelMigrationMarkerSchema.parse({ version: 1, channels }))}\n`;
}
