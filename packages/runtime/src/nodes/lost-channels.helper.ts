import type { ChannelEntry, ConversationStore } from '@sheavly/core/store/store.types';
import { toStoreError } from '@sheavly/core/store/store.utils';
import {
  cursorKind,
  cursorNumber,
  isConversationChannel,
} from '@sheavly/protocol/channel/channel.utils';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { ConversationOrder } from './conversation-order.service.js';
import { isKnownChannelFormat } from './item-entry.utils.js';
import { byteCursor, lostEntry, sequenceCursor } from './node-channel-entries.utils.js';
import type { LostChannels } from './nodes.types.js';

/**
 * Closes, as `lost`, every node channel conversation `id` has stored that never reached its
 * `closed` entry: the server stopped under the node. It is the repair of a reopened conversation,
 * and runs before the conversation's own nodes exist, so every unfinished channel in the store is a
 * previous process's. A channel that already ends in `closed` is left alone, so running it again
 * changes nothing. A channel of the conversation itself (the tree) is not a node's, its writer goes
 * on from what it stored, and it is left alone. So is a channel named in `keep`: an agent the
 * reopened conversation goes on with, whose writer continues it where it stands.
 *
 * The `lost` entry has no outcome and no exit code, since nobody saw the node end, and goes where
 * the channel stood: the next number in a numbered channel, the last offset in a counted one. A
 * channel the store refuses another entry for (it is at a limit) cannot be closed, and is listed
 * in `full`: with no `closed` entry in a conversation that is not live, it already reads as lost.
 * A channel whose `opened` entry names a form this release does not know is written by a newer
 * release and is not appended to: it is listed in `unsupported` and left as it is.
 *
 * It is a repair of a log that is not the record (the stream is), so it is best effort: a channel
 * the store cannot read or close (a damaged file, a disk that failed) is listed in `failed` with
 * why, and the rest are still repaired, rather than one bad file stopping a conversation from
 * reopening. Only a store that cannot list the channels at all throws.
 */
export async function closeLostChannels(params: {
  store: Pick<ConversationStore, 'channel' | 'channels'>;
  id: ConversationId;
  at: number;
  order: ConversationOrder;
  /** The channels not to close: the agents that are gone on with. */
  keep?: ReadonlySet<string> | undefined;
}): Promise<LostChannels> {
  const { store, id, at, order, keep } = params;
  const result: LostChannels = { closed: [], full: [], unsupported: [], failed: [] };

  for (const channel of await store.channels(id)) {
    if (isConversationChannel(channel) || keep?.has(channel)) continue;

    try {
      const repair = await closeOne({ log: store.channel({ id, channel }), channel, at, order });

      if (repair === 'closed') result.closed.push(channel);
      else if (repair === 'unsupported') result.unsupported.push(channel);
    } catch (caughtError) {
      const failure = toStoreError({
        error: caughtError,
        message: `Could not close the stored channel of node ${channel}`,
      });

      if (failure.reason === 'quota') result.full.push(channel);
      else result.failed.push({ channel, failure });
    }
  }

  return result;
}

/**
 * Closes `channel` as lost when it does not end in `closed`: `closed` when it did, `unsupported`
 * when it needed it but its form is one this release does not know, and `left` when it needed
 * nothing. Appends nothing to a channel of an unknown form: it is data of a newer release. Throws
 * what the store does.
 */
async function closeOne(params: {
  log: ReturnType<ConversationStore['channel']>;
  channel: string;
  at: number;
  order: ConversationOrder;
}): Promise<'closed' | 'unsupported' | 'left'> {
  const { log, channel, at, order } = params;
  const last = await lastEntryOf(log);

  if (!last || last.type === 'closed') return 'left';

  if (!(await hasKnownFormat(log))) return 'unsupported';

  await log.append(order.stamp(lostEntry({ channel, cursor: lostCursor(last), at })));

  return 'closed';
}

/** Whether the channel's first entry, the `opened` one, names no form or one this release knows. */
export async function hasKnownFormat(
  log: ReturnType<ConversationStore['channel']>,
): Promise<boolean> {
  for await (const opened of log.read('start')) return isKnownChannelFormat(opened);

  return true;
}

/** The newest entry of `log`, or none for a channel that holds nothing. */
async function lastEntryOf(log: ReturnType<ConversationStore['channel']>) {
  let last: ChannelEntry | undefined;

  for await (const entry of log.read({ tail: 1 })) last = entry;

  return last;
}

/**
 * Where a channel that ended in `last` stands: the next position of a numbered channel, the same
 * offset of a counted one (nothing was written after what its last entry saw).
 */
function lostCursor(last: ChannelEntry): string {
  const number = cursorNumber(last.cursor);

  return cursorKind(last.cursor) === 'sequence' ? sequenceCursor(number + 1) : byteCursor(number);
}
