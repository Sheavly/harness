import type { ChannelLog, ConversationStore, NewChannel } from '@sheavly/core/store/store.types';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { LegacyStreamEntry } from '../../format-steps/stream-to-channels/stream-form.types.js';
import type { BuildProblem } from './pre-channel.types.js';

/**
 * What `ExistingChannelsTree` reads of a store: the stream, the channel names and the entries of a
 * channel. Any `ConversationStore` is one, and so is what a format step gets of one conversation's
 * files, which has no channel to write to.
 */
export type ExistingTreeSource = {
  /** The entries of conversation `id`'s old stream, in `seq` order, by the strict reader. */
  stream(id: ConversationId): AsyncIterable<LegacyStreamEntry>;
  channels: ConversationStore['channels'];
  channel(params: { id: ConversationId; channel: string }): Pick<ChannelLog, 'read'>;
};

/**
 * The tree channel to add to a conversation that has agent channels, and what was left off it:
 * counts of problems (`channels_unmatched`), never what a channel held.
 */
export type ExistingTree = { tree: NewChannel; problems: BuildProblem[] };

/**
 * An agent channel a conversation already has, as its first entry (`opened`) says: the node's id
 * (the channel's name), the node that started it, when and by which call it started, and when its
 * channel was opened. It is what ties a session of the stream to the channel that holds its work.
 */
export type AgentChannel = {
  id: NodeId;
  parent: NodeId | undefined;
  startedAt: number;
  spawnedBy: string | undefined;
  at: number;
};
