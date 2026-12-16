import { StoreError } from '@sheavly/core/errors/store.errors';
import type { ConversationFiles } from '@sheavly/core/store/format.types';
import { migrationStreamEntries } from '../stream-to-channels/stream-form-lines.helper.js';
import { TREE_CHANNEL } from './tree-for-channels.constants.js';
import { writtenTreeOpeningSchema } from './tree-for-channels-written.validator.js';

/**
 * The channel names, or none when the listing itself fails (a `channels` that is a file, a folder
 * that denies listing). Evidence that cannot be listed never refuses a conversation: the step is
 * not due, nothing is stamped and it is asked again at the next access. Listing is all
 * `channels()` does, so a `StoreError` from it is never damage in the data.
 */
async function listedChannels(files: ConversationFiles): Promise<readonly string[] | undefined> {
  try {
    return await files.channels();
  } catch (caughtError) {
    if (caughtError instanceof StoreError && caughtError.reason === 'failed') return undefined;
    throw caughtError;
  }
}

/**
 * Whether the conversation has a tree channel: one name in a listing, nothing is read. A listing
 * that fails says no.
 */
export async function hasTree(files: ConversationFiles): Promise<boolean> {
  return (await listedChannels(files))?.includes(TREE_CHANNEL) === true;
}

/**
 * Whether the conversation has channels and none of them is the tree, and its stream has an entry
 * to build the tree from: the one state the step moves. The listing answers first, and the stream is
 * read (its first entry only) just for a conversation that has channels and no tree.
 */
export async function lacksTreeItCouldHave(files: ConversationFiles): Promise<boolean> {
  const channels = await listedChannels(files);

  if (!channels || channels.length === 0 || channels.includes(TREE_CHANNEL)) return false;

  const stream = migrationStreamEntries({ files })[Symbol.asyncIterator]();

  try {
    return (await stream.next()).done !== true;
  } finally {
    // The read stops after its first entry: a reader that is not closed keeps its file open.
    await stream.return?.();
  }
}

/** Whether the tree channel is there and starts with its own opening entry, in the form the step writes. */
export async function holdsTree(files: ConversationFiles): Promise<boolean> {
  if (!(await hasTree(files))) return false;

  const entries = files.readChannel(TREE_CHANNEL)[Symbol.asyncIterator]();

  try {
    const first = await entries.next();

    return first.done !== true && writtenTreeOpeningSchema.safeParse(first.value).success;
  } finally {
    await entries.return?.();
  }
}
