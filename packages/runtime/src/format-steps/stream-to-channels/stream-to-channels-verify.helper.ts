import type { ConversationFiles } from '@sheavly/core/store/format.types';
import { migrationStreamEntries } from './stream-form-lines.helper.js';
import { WRITTEN_OPENING_TYPE, WRITTEN_TREE_CHANNEL } from './stream-to-channels.constants.js';
import { writtenEntrySchema } from './stream-to-channels-written.validator.js';

/** Whether the stream has an entry the migration would read; only the first is read. */
export async function streamHasEntry(files: ConversationFiles): Promise<boolean> {
  const entries = migrationStreamEntries({ files })[Symbol.asyncIterator]();

  try {
    return (await entries.next()).done !== true;
  } finally {
    // The read stops after its first entry: a reader that is not closed keeps its file open.
    await entries.return?.();
  }
}

/**
 * Whether the conversation holds what the step writes: a `tree` channel and, for every channel
 * there is, a first entry that has the head of the form and is the channel's own opening. A
 * conversation with no `tree` fails: the step only runs where it applies, so it has made one.
 * The first line of each channel is read, never a whole log.
 */
export async function holdsStreamToChannelsResult(files: ConversationFiles): Promise<boolean> {
  const channels = await files.channels();

  if (!channels.includes(WRITTEN_TREE_CHANNEL)) return false;

  for (const channel of channels) {
    if (!(await opensItself({ files, channel }))) return false;
  }

  return true;
}

/** Whether the first line of `channel` is its own `opened` entry, in the form the step writes. */
async function opensItself(params: {
  files: ConversationFiles;
  channel: string;
}): Promise<boolean> {
  const { files, channel } = params;
  const lines = files.readJsonLines(`channels/${channel}.jsonl`)[Symbol.asyncIterator]();

  try {
    const first = await lines.next();

    if (first.done === true) return false;

    const head = writtenEntrySchema.safeParse(first.value);

    return head.success && head.data.channel === channel && head.data.type === WRITTEN_OPENING_TYPE;
  } finally {
    await lines.return?.();
  }
}
