import path from 'node:path';
import type { ChannelLimits, NewChannel } from '@sheavly/core/store/store.types';
import { assertChannelName } from '@sheavly/core/store/store.utils';
import { channelNameSchema } from '@sheavly/protocol/channel/channel.validator';
import { namedPath } from '../safe-path/safe-path.helper.js';
import { ChannelFile } from './channel-file.service.js';
import { channelNamesIn } from './channel-migration.helper.js';
import { ChannelMigration } from './channel-migration.service.js';
import type { MigrationStepHook } from './channel-migration.types.js';
import { ChannelQuota } from './channel-quota.service.js';
import { addChannelLog, createChannelSet } from './channel-set.helper.js';
import type { ChannelSetStepHook } from './channel-set.types.js';
import {
  CHANNEL_FULL_SUFFIX,
  CHANNEL_INDEX_SUFFIX,
  CHANNEL_LOG_SUFFIX,
  CHANNELS_FOLDER,
} from './conversation-store.constants.js';

/**
 * One conversation's channel logs, `<conversation>/channels/<channel>.jsonl`, one file each,
 * all held to one `ChannelQuota`. A channel is named for a node id or is `tree`; those are the only
 * names that become a file, so no id or path from outside can name another one.
 */
export class ConversationChannels {
  readonly #folder: string;
  readonly #quota: ChannelQuota;
  readonly #files = new Map<string, ChannelFile>();

  readonly #conversation: string;
  readonly #limits: ChannelLimits;

  /** `folder` is the conversation's own folder. */
  constructor(params: { folder: string; limits: ChannelLimits }) {
    this.#conversation = params.folder;
    this.#limits = params.limits;
    this.#folder = path.join(params.folder, CHANNELS_FOLDER);
    this.#quota = new ChannelQuota({ folder: this.#folder, limits: params.limits });
  }

  /**
   * The replacement of this conversation's channel logs, whose files are changed through the
   * channels' own queues and which counts the quota again when it is done. `step` is for a test.
   */
  migrations(params: { step?: MigrationStepHook } = {}): ChannelMigration {
    return new ChannelMigration({
      folder: this.#conversation,
      limits: this.#limits,
      swap: async ({ channel, change }) => this.logOf(channel).changeFiles(change),
      recount: async () => this.#quota.recount(),
      ...(params.step && { step: params.step }),
    });
  }

  /**
   * Creates this conversation's channels from `channels` when it has none (`createChannelSet`), and
   * says whether it did. It runs on the `tree` channel's queue, after the appends already queued
   * there and before any behind it, so two sets made at once are made one after the other (the
   * second finds the first's channels); and before that slot ends every channel forgets what it
   * kept and the count is made again from disk, so a conversation that had none and now has some is
   * read and counted as it is, even when the call failed after the set was put in place. `step` is
   * for a test.
   */
  async createSet(params: {
    channels: readonly NewChannel[];
    step?: ChannelSetStepHook;
  }): Promise<{ created: boolean }> {
    let result = { created: false };

    await this.logOf('tree').changeFiles(async () => {
      try {
        result = await createChannelSet({
          folder: this.#conversation,
          channels: params.channels,
          limits: this.#limits,
          step: params.step,
        });
      } finally {
        // Inside the slot, so no append on `tree` can reserve against counts of the old folder. Also
        // after a failure: one after the commit leaves the set in place. The `tree` channel itself
        // is forgotten when this slot ends, and waiting for its queue from inside it would never end.
        await this.#forgetBesides('tree');
      }
    });

    return result;
  }

  /**
   * Adds `channel` when it has no log (`addChannelLog`), and says whether it did. It runs on that
   * channel's own queue, after the appends already queued there and before any behind it, and
   * before the slot ends the channel forgets what it kept and the count is made again from disk,
   * so the new log is read and counted as it is, even when the call failed after it was put in
   * place. `step` is for a test.
   */
  async addOne(params: {
    channel: NewChannel;
    step?: ChannelSetStepHook;
  }): Promise<{ created: boolean }> {
    let result = { created: false };

    await this.logOf(params.channel.channel).changeFiles(async () => {
      try {
        result = await addChannelLog({
          folder: this.#conversation,
          channel: params.channel,
          limits: this.#limits,
          step: params.step,
        });
      } finally {
        await this.#quota.recount();
      }
    });

    return result;
  }

  /** The log of `channel`; throws a `StoreError` for a name that is not a node id or `tree`. */
  logOf(channel: string): ChannelFile {
    const known = this.#files.get(channel);

    if (known) return known;

    assertChannelName(channel);

    const named = (extension: string) =>
      namedPath({ folder: this.#folder, name: channel, extension, shape: channelNameSchema });
    const file = new ChannelFile({
      file: named(CHANNEL_LOG_SUFFIX),
      markerFile: named(CHANNEL_FULL_SUFFIX),
      indexFile: named(CHANNEL_INDEX_SUFFIX),
      channel,
      quota: this.#quota,
    });

    this.#files.set(channel, file);

    return file;
  }

  /**
   * The channels the folder holds: a regular file `<channel>.jsonl` whose name is a node id or
   * `tree`. Anything else in the folder (a marker, a link, a stray file) is not a channel the store
   * made. A conversation with no folder has none.
   */
  async names(): Promise<string[]> {
    return channelNamesIn(this.#folder);
  }

  /**
   * Forgets what every channel kept and the count, once the conversation's folder is deleted, so
   * one made again under the same id starts from nothing. The channels stay the same objects: a
   * caller that holds one and one made after share one queue, never two on one file. Waits for
   * appends already queued.
   */
  async forget(): Promise<void> {
    await this.#forgetBesides(undefined);
  }

  /** `forget`, except for `except`, which the caller is running inside the queue of. */
  async #forgetBesides(except: string | undefined): Promise<void> {
    for (const [channel, file] of this.#files) {
      if (channel !== except) await file.forget();
    }

    this.#quota.forget();
  }
}
