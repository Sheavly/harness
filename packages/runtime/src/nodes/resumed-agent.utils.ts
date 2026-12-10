import { StoreError } from '@sheavly/core/errors/store.errors';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import { RESTORED_AGENT_FIELDS } from './nodes.constants.js';
import type {
  AgentNodeView,
  Begun,
  NodeChannelStorage,
  NodeRecord,
  ResumedStart,
  ResumedTree,
  ResumeSources,
} from './nodes.types.js';
import { isOpenState } from './nodes.utils.js';

/**
 * The agent nodes a stored tree channel last held, by id, for a reopen to compare the agents it goes
 * on with against. Nothing for a tree that was not stored or cannot be gone on from.
 */
export function storedAgentsOf(
  resumed: ResumedTree | undefined,
): ReadonlyMap<NodeId, AgentNodeView> | undefined {
  if (!resumed || 'failure' in resumed) return undefined;

  return new Map(resumed.agents.map((node) => [node.id, node]));
}

/** The sources `NodeChannelWriter` begins a reopened agent's channel from; `restored` is `NodeRegistry.restoredIds()`. */
export function resumeSourcesOf(params: {
  storage: Pick<NodeChannelStorage, 'resumedAgents' | 'resumedTree'>;
  restored: ReadonlySet<NodeId> | undefined;
}): ResumeSources {
  const { storage } = params;

  return {
    channels: storage.resumedAgents,
    stored: storedAgentsOf(storage.resumedTree),
    restored: params.restored ?? new Set(),
  };
}

const brokenState = (): Begun => ({ kind: 'sequence', next: 0, broken: true, written: 0 });

/**
 * How the channel of agent `node` begins when a reopen put it back: none for a node that was not
 * restored under its stored id (a brand-new one opens its channel). One with a stored channel goes
 * on after its newest entry. One whose channel cannot be gone on from, or that the host read no
 * channel for, is broken with the failure to tell: its channel is in the store already, so a second
 * `opened` entry would corrupt it. The host does not hand such a node to the registry (the main
 * agent included): it drops it, and what is under it, before the sessions are restored, so it gets
 * a new node and a new channel; this is the guard for a node restored under its id all the same.
 */
export function resumedStartOf(params: {
  node: NodeRecord;
  sources: ResumeSources;
}): ResumedStart | undefined {
  const { node, sources } = params;
  const resumed = sources.channels?.get(node.id);

  if (resumed && 'failure' in resumed) {
    return { state: brokenState(), failure: resumed.failure, changed: false };
  }

  if (resumed) {
    const { node: channelNode, ...position } = resumed;
    const change = restoredAgentChange({
      node,
      stored: sources.stored?.get(node.id),
      channel: channelNode,
    });

    return { state: { kind: 'sequence', ...position, broken: false }, changed: change !== 'same' };
  }

  if (!sources.restored.has(node.id)) return undefined;

  const failure = new StoreError({
    reason: 'invalid',
    message: `The stored channel of node ${node.id} was not read, so it cannot be gone on from`,
  });

  return { state: brokenState(), failure, changed: false };
}

/** The ids of the agent nodes in `nodes` that are open: the ones a reopen goes on with. */
export function openAgentIdsOf(nodes: readonly NodeRecord[]): Set<NodeId> {
  return new Set(
    nodes.filter((node) => node.kind === 'agent' && isOpenState(node.state)).map(({ id }) => id),
  );
}

/**
 * How the agent node a reopen goes on with stands against the node the stored tree last held for it:
 * `new` when the tree has none, `same` when no field a restore sets differs (nothing is written for
 * it, so reopening again and again adds nothing), `changed` otherwise (a run that was cut off is now
 * idle): a `node_updated` and an `updated` entry say so. A channel that is written compares with
 * the node its own newest entry holds (`channel`) before the tree's, so it needs no stored tree to
 * write nothing the second time; with neither, the agent is `new`.
 */
export function restoredAgentChange(params: {
  node: NodeRecord;
  stored: AgentNodeView | undefined;
  channel?: AgentNodeView | undefined;
}): 'new' | 'same' | 'changed' {
  const { node } = params;
  const known = params.channel ?? params.stored;

  if (!known) return 'new';

  return RESTORED_AGENT_FIELDS.every((field) => node[field] === known[field]) ? 'same' : 'changed';
}
