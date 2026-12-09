import { CHANNEL_INDEX_SUFFIX, CHANNELS_FOLDER } from './conversation-store.constants.js';

/**
 * Whether `name`, a file's path (parts joined by `/` or by the platform's separator, relative to a
 * conversation's folder or to anything above it), ends in a channel reader's index cache
 * (`channels/<channel>.idx`). The channel reader writes it on the first scan of a long channel, from
 * whichever path reads first, so a check that a read "changes nothing" must leave these files out.
 * Built from the same constants as the reader's own path, so the two cannot drift.
 */
export function isChannelIndexCache(name: string): boolean {
  const [file, folder] = name.split(/[\\/]/).toReversed();

  return folder === CHANNELS_FOLDER && file?.endsWith(CHANNEL_INDEX_SUFFIX) === true;
}
