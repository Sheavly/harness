import { StoreError } from '@sheavly/core/errors/store.errors';
import type { ConversationFiles } from '@sheavly/core/store/format.types';
import { isConversationChannel } from '@sheavly/protocol/channel/channel.utils';
import type { ChannelMigrationStore } from '../../migration/migration.types.js';
import {
  currentRecord,
  knownUnreadable,
  nodeChannelStats,
} from '../../migration/unreadable-record.utils.js';
import { TREE_CHANNEL } from './item-model-for-agent-channels.constants.js';
import {
  earlierAgentOpeningSchema,
  itemFormOpeningSchema,
} from './item-model-for-agent-channels-forms.validator.js';

/**
 * The channel names, none when the listing itself fails: evidence that cannot be listed never
 * refuses a conversation, the step is not due and is asked again at the next access.
 */
function channelNames(files: ConversationFiles): Promise<readonly string[]> {
  return files.channels().catch((caughtError: unknown) => {
    if (caughtError instanceof StoreError && caughtError.reason === 'failed') return [];

    throw caughtError;
  });
}

/** Whether the conversation has a tree channel: one name in a listing, nothing is read. */
export async function hasTree(files: ConversationFiles): Promise<boolean> {
  return (await channelNames(files)).includes(TREE_CHANNEL);
}

/**
 * The first entry of `channel` as `head`, none for an empty channel or one whose first entry is
 * DAMAGED (not JSON, not an entry). That is the old path's rule too (`profileChannels`): a channel
 * it cannot read the head of is not told apart from one that is no agent's, so it is not named as
 * unreadable and is left alone, never a reason to refuse the conversation; the repair of lost
 * channels reports a damaged file. A head that FAILED to be read (the disk refused it: a store
 * failure that is not damage) says nothing about the channel, so `failed` is true and the step
 * neither converts nor stamps: it is asked again at the next access. The read stops after the
 * first entry and closes its reader, so a long log is never read.
 */
async function headOf(params: {
  files: ConversationFiles;
  channel: string;
}): Promise<{ head: unknown; failed: boolean }> {
  const entries = params.files.readChannel(params.channel)[Symbol.asyncIterator]();

  try {
    const first = await entries.next();

    return { head: first.done === true ? undefined : first.value, failed: false };
  } catch (caughtError) {
    if (!(caughtError instanceof StoreError)) throw caughtError;

    return { head: undefined, failed: caughtError.reason === 'failed' && !caughtError.damaged };
  } finally {
    await entries.return?.();
  }
}

/**
 * The agent channels an earlier run found unreadable and that are as it saw them: the hint the old
 * path keeps (`channels.unreadable.json`). A hint that cannot be had says none, so the channels are
 * looked at as if there were no hint.
 */
async function namedUnreadable(files: ConversationFiles): Promise<ReadonlySet<string>> {
  const migrations = files.migrateChannels();

  try {
    return knownUnreadable({
      record: currentRecord(await migrations.unreadable()),
      stats: nodeChannelStats(await migrations.statChannels()),
    });
  } catch (caughtError) {
    if (caughtError instanceof StoreError) return new Set();

    throw caughtError;
  }
}

/**
 * Whether the conversation has an agent channel in the earlier form (its first entry is `opened`
 * with no `format`) that the hint does not name: one the step has to convert. Each channel's first
 * entry is read, and the hint only once a channel of the earlier form is found, so a conversation
 * whose channels are all in the item form costs one listing and one read per channel. `headFailed`
 * is true when no such channel was found and the head of one could not be read (an I/O failure):
 * that conversation is not known to be converted.
 */
export async function scanAgentChannels(
  files: ConversationFiles,
): Promise<{ due: boolean; headFailed: boolean }> {
  let named: ReadonlySet<string> | undefined;
  let headFailed = false;

  for (const channel of await channelNames(files)) {
    if (isConversationChannel(channel)) continue;

    const { head, failed } = await headOf({ files, channel });

    headFailed ||= failed;

    if (!earlierAgentOpeningSchema.safeParse(head).success) continue;

    named ??= await namedUnreadable(files);

    if (!named.has(channel)) return { due: true, headFailed };
  }

  return { due: false, headFailed };
}

/** Whether the first entry of `channel` names the item form: what a converted channel starts with. */
export async function startsInItemForm(params: {
  files: ConversationFiles;
  channel: string;
}): Promise<boolean> {
  return itemFormOpeningSchema.safeParse((await headOf(params)).head).success;
}

/**
 * Drops the failure the old path may have kept with the conversation ("the whole migration failed,
 * and no channel changed since"), keeping the channels it names. Under the chain a failed upgrade is
 * remembered by the framework, by what the files looked like, so the step is given a fresh try
 * instead of answering from that record.
 */
export async function forgetKeptFailure(files: ConversationFiles): Promise<void> {
  const migrations = files.migrateChannels();
  const record = await migrations.unreadable();

  if (!record?.failure) return;

  const { failure: _failure, ...kept } = record;

  await migrations.noteUnreadable(kept);
}

/** What `AgentChannelMigration` reads and writes, taken from the conversation's files and nothing else. */
export function migrationStoreOf(files: ConversationFiles): ChannelMigrationStore {
  return {
    channel: ({ channel }) => ({ read: () => files.readChannel(channel) }),
    channels: async () => files.channels(),
    migrateChannels: () => files.migrateChannels(),
  };
}
