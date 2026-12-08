import type { NewChannel } from '@sheavly/core/store/store.types';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { BuildProblem } from './pre-channel.types.js';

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
