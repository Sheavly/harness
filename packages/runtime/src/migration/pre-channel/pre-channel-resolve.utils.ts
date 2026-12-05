import type { NodeId } from '@sheavly/protocol/node/node.types';
import type {
  AgentPlan,
  NodePlan,
  PlanDraft,
  PreChannelPlan,
  RunDecision,
  SessionFallback,
  SpawnPoint,
  WorkPlan,
} from './pre-channel.types.js';

/**
 * The old cursor of the parent's channel a child's spawn point names: the parent's newest entry of
 * the earlier form when the child appeared. The parent's channel holds its `opened` entry, then its
 * steps and the start entries of the runs that are told, in the order they happened, so the newest
 * is the one at position `steps + told runs`.
 */
function spawnCursorOf(params: {
  spawn: SpawnPoint;
  decisions: ReadonlyMap<NodeId, readonly (RunDecision | undefined)[]>;
}): string {
  const { spawn, decisions } = params;
  const told = (decisions.get(spawn.parent) ?? [])
    .slice(0, spawn.runs)
    .filter((decision) => decision !== undefined).length;

  return `s${String(spawn.steps + told)}`;
}

/**
 * The plan, once the history is joined: each child's spawn point as the old cursor it names, each
 * parent's set of the cursors its children name, and each main agent's run decisions.
 */
export function resolvePlan(params: {
  draft: PlanDraft;
  decisions: ReadonlyMap<NodeId, readonly (RunDecision | undefined)[]>;
  fallback: SessionFallback;
  windowJoined: number;
}): PreChannelPlan {
  const { draft, decisions, fallback, windowJoined } = params;
  const named = new Map<NodeId, Set<string>>();
  const cursors = new Map<NodeId, string | undefined>();

  for (const node of draft.nodes) {
    const cursor = node.spawn && spawnCursorOf({ spawn: node.spawn, decisions });

    cursors.set(node.id, cursor);

    if (node.spawn && cursor !== undefined) {
      named.set(node.spawn.parent, (named.get(node.spawn.parent) ?? new Set()).add(cursor));
    }
  }

  const nodes = draft.nodes.map((node): NodePlan => {
    const spawnedAt = cursors.get(node.id);

    if (node.shape === 'work') {
      const { spawn: _spawn, ...rest } = node;
      const work: WorkPlan = { ...rest, spawnedAt };

      return work;
    }

    const { spawn: _spawn, records: _records, ...rest } = node;
    const agent: AgentPlan = {
      ...rest,
      spawnedAt,
      named: named.get(node.id) ?? new Set(),
      runs: decisions.get(node.id) ?? [],
    };

    return agent;
  });

  return {
    nodes,
    lanes: draft.lanes,
    endSeq: draft.endSeq,
    endAt: draft.endAt,
    queueEntries: draft.queueEntries,
    approvals: draft.approvals,
    releases: draft.releases,
    lost: draft.lost,
    fallback,
    windowJoined,
  };
}
