import type { DropReason } from '../migration.types.js';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { TaskInfo } from '@sheavly/protocol/task/task.types';
import type { BuildProblem } from './pre-channel.types.js';

/** The old cursor-to-new maps the agent channels left, by node, for the children that name them. */
export type SpawnMaps = Map<NodeId, ReadonlyMap<string, string>>;

/**
 * The node a launched task is, from the task as an event carries it and the node of the agent whose
 * channel the event is on (`launcher`); none when the plan has none.
 */
export type TaskNodeLookup = (params: { task: TaskInfo; launcher: NodeId }) => NodeId | undefined;

/** What an agent's channel tells whoever collects what was found while it was built. */
export type AgentNotes = {
  /** A problem was found, `count` times (once when no count is given). */
  noteProblem: (params: { kind: BuildProblem['kind']; count?: number }) => void;
  /** What the transform left out of the channel, by reason. */
  noteDropped: (dropped: Readonly<Record<DropReason, number>>) => void;
};
