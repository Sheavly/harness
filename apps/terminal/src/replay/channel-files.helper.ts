import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { channelNameSchema } from '@sheavly/protocol/channel/channel.validator';
import { isMissingPath } from '@sheavly/runtime/errors/errors.utils';
import { CHANNEL_LOG_SUFFIX, CHANNELS_FOLDER } from './replay.constants.js';
import type { ChannelFile } from './replay.types.js';

/**
 * The channels a conversation folder holds: `channels/<channel>.jsonl` for the tree, the usage
 * channel and each node, by name. Nothing else in or beside that folder is a channel: the
 * `.idx` and `.full` files next to a log, a `.replace` file being written, and the folders and
 * markers a migration leaves (`channels.importing/`, `channels.adding/`, `channels.before-items/`,
 * `channels.migrating.json`, `channels.unreadable.json`) are never listed, as only a name a
 * channel can have, with `.jsonl` after it, counts. No folder, or none holding a channel, gives
 * none: a conversation stored before channels. Ordered by name.
 */
export async function listChannelFiles(folder: string): Promise<ChannelFile[]> {
  const channels = path.join(folder, CHANNELS_FOLDER);
  let found;

  try {
    found = await readdir(channels, { withFileTypes: true });
  } catch (caughtError) {
    if (isMissingPath(caughtError)) return [];
    throw caughtError;
  }

  return found
    .filter((entry) => entry.isFile() && entry.name.endsWith(CHANNEL_LOG_SUFFIX))
    .map((entry) => ({ name: entry.name.slice(0, -CHANNEL_LOG_SUFFIX.length), entry }))
    .filter(({ name }) => channelNameSchema.safeParse(name).success)
    .map(({ name, entry }) => ({ channel: name, file: path.join(entry.parentPath, entry.name) }))
    .toSorted((a, b) => (a.channel < b.channel ? -1 : 1));
}
