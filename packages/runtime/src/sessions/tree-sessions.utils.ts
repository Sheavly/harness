import { counterOfNodeId, nodeIdTextFor } from '@sheavly/protocol/node/node-id.utils';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { SessionId, SessionInfo } from '@sheavly/protocol/session/session.types';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import type { AgentNodeView as AgentNode, ReleasedSession } from '../nodes/nodes.types.js';
import { sessionDetailsOf } from './session-nodes.utils.js';
import { MAX_SESSION_DEPTH } from './sessions.constants.js';
import { parentsFirst } from './sessions.utils.js';
import type { TreeSessions } from './sessions.types.js';

/**
 * The main session's id: the newest root agent that names one (the main session keeps its id across
 * lives), or a fresh one for a conversation stored before the id was written, which is then
 * written from the reopen on.
 */
function mainSessionId(params: { agents: readonly AgentNode[]; fresh: () => SessionId }) {
  const named = params.agents.findLast((node) => node.parent === undefined && node.sessionId);

  return named?.sessionId ?? params.fresh();
}

/**
 * `node` as the session it is. A sub-agent needs `parent`, the session that started it, and the call
 * that did; a node without either is not a session that can be put back.
 */
function sessionOf(params: {
  node: AgentNode;
  id: SessionId;
  parent: SessionInfo | undefined;
}): SessionInfo | undefined {
  const { node, id, parent } = params;
  const details = sessionDetailsOf({ node, id, title: node.title, status: node.status });

  if (node.parent === undefined) return { ...details, rootId: id, depth: 1 };
  if (!parent || node.spawnedBy === undefined) return undefined;

  return {
    ...details,
    parentId: parent.id,
    startedByCall: node.spawnedBy,
    rootId: parent.rootId,
    depth: parent.depth + 1,
  };
}

/**
 * A released session that has no agent node at all (its channel was cut) as the little the release
 * entry says of it: who started it and when. It reads as interrupted, so no report is owed for it.
 */
function releasedStub(params: {
  release: ReleasedSession;
  parent: SessionInfo | undefined;
}): SessionInfo {
  const { release, parent } = params;
  const base = {
    id: release.id,
    title: '',
    state: 'interrupted' as const,
    lastOutcome: 'interrupted' as const,
    startedAt: release.startedAt,
    endedAt: release.startedAt,
  };

  if (release.parentId === undefined) return { ...base, rootId: release.id, depth: 1 };

  return {
    ...base,
    parentId: release.parentId,
    startedByCall: callIdSchema.parse(''),
    rootId: parent?.rootId ?? release.parentId,
    depth: (parent?.depth ?? 1) + 1,
  };
}

/**
 * Each session of `latest` that can be put back, as its parent chain allows, in `latest`'s order. A
 * session's parent is resolved through the node it names, wherever that node stands, so the order
 * the nodes first appeared in does not matter. The chain is walked upward with a loop, not
 * recursion, and a chain that comes back on itself resolves none of its members.
 */
function infosOf(params: {
  latest: ReadonlyMap<SessionId, AgentNode>;
  sessionIdOf: ReadonlyMap<NodeId, SessionId>;
}): Map<SessionId, SessionInfo> {
  const { latest, sessionIdOf } = params;
  const done = new Map<SessionId, SessionInfo | undefined>();

  for (const start of latest.keys()) {
    const chain: SessionId[] = [];
    const onChain = new Set<SessionId>();
    let next: SessionId | undefined = start;

    while (next !== undefined && !done.has(next) && !onChain.has(next)) {
      const parentNode: NodeId | undefined = latest.get(next)?.parent;

      chain.push(next);
      onChain.add(next);
      next = parentNode === undefined ? undefined : sessionIdOf.get(parentNode);
    }

    // `next` is now a session already settled, one of this chain (a cycle) or none.
    let parent = next === undefined ? undefined : done.get(next);

    for (const id of chain.toReversed()) {
      const node = latest.get(id);

      parent = node && sessionOf({ node, id, parent });
      done.set(id, parent);
    }
  }

  const infos = new Map<SessionId, SessionInfo>();

  for (const id of latest.keys()) {
    const info = done.get(id);

    if (info) infos.set(id, info);
  }

  return infos;
}

/**
 * The live sessions in `infos` that hang from a released session, at any depth, in `infos`' order.
 * Adds them to `releasedIds`. Parents are visited before their children (by depth), so it does not
 * depend on the order of `infos`.
 */
function releasedWithParent(params: {
  infos: ReadonlyMap<SessionId, SessionInfo>;
  releasedIds: Set<SessionId>;
}): SessionInfo[] {
  const { infos, releasedIds } = params;
  const cascaded = new Set<SessionId>();

  for (const info of [...infos.values()].sort((a, b) => a.depth - b.depth)) {
    if (releasedIds.has(info.id) || !('parentId' in info) || !releasedIds.has(info.parentId)) {
      continue;
    }

    releasedIds.add(info.id);
    cascaded.add(info.id);
  }

  return [...infos.values()].filter(({ id }) => cascaded.has(id));
}

/**
 * The live sessions a reopen goes on with, each under the node it had: the session's newest node
 * names the session (`sessionId`: a node written before the id was cannot be gone on from), is
 * still `running` or `idle`, and is the main agent's, or hangs from the node its parent session
 * goes on with. A child whose stored parent node is not that one (the parent was lost, ended, or
 * has a newer node since: a conversation stored before a reopen kept its nodes) is left to end as
 * before, and so is a session whose node id is not an agent's counter id, is another open
 * session's already (by number), or that is deeper than `MAX_SESSION_DEPTH`: an odd tree never
 * throws. Whether the counter has issued the number is known only once the registry exists, so
 * `restoreSessions` falls back for that. Parents are visited before their children, by depth.
 */
function openNodesOf(params: {
  infos: ReadonlyMap<SessionId, SessionInfo>;
  latest: ReadonlyMap<SessionId, AgentNode>;
  sessionIdOf: ReadonlyMap<NodeId, SessionId>;
  releasedIds: ReadonlySet<SessionId>;
}): Map<SessionId, NodeId> {
  const { infos, latest, sessionIdOf, releasedIds } = params;
  const open = new Map<SessionId, NodeId>();
  const taken = new Set<number>();

  for (const info of [...infos.values()].sort((a, b) => a.depth - b.depth)) {
    const node = latest.get(info.id);

    if (node?.sessionId === undefined || releasedIds.has(info.id)) continue;

    if (node.state !== 'running' && node.state !== 'idle') continue;

    if (info.depth > MAX_SESSION_DEPTH) continue;

    const counter = agentCounterOf(node.id);

    if (counter === undefined || taken.has(counter)) continue;

    if (!hangsFromOpenParent({ node, sessionIdOf, open })) continue;

    taken.add(counter);
    open.set(info.id, node.id);
  }

  return open;
}

/** Whether `node` is a main agent's or hangs from the very node its parent session goes on with. */
function hangsFromOpenParent(params: {
  node: AgentNode;
  sessionIdOf: ReadonlyMap<NodeId, SessionId>;
  open: ReadonlyMap<SessionId, NodeId>;
}): boolean {
  const { node, sessionIdOf, open } = params;

  if (node.parent === undefined) return true;

  const parentSession = sessionIdOf.get(node.parent);

  return parentSession !== undefined && open.get(parentSession) === node.parent;
}

/**
 * Since when each session in `openNodes` whose node is idle has been: the stored time its node took
 * that state. One that was running has none, since only the reopen idles it (and writes that down).
 */
function idleSinceOf(params: {
  openNodes: ReadonlyMap<SessionId, NodeId>;
  latest: ReadonlyMap<SessionId, AgentNode>;
  stateSince: ReadonlyMap<NodeId, number> | undefined;
}): Map<SessionId, number> {
  const { openNodes, latest, stateSince } = params;
  const idleSince = new Map<SessionId, number>();

  for (const [id, nodeId] of openNodes) {
    const since = stateSince?.get(nodeId);

    if (since !== undefined && latest.get(id)?.state === 'idle') idleSince.set(id, since);
  }

  return idleSince;
}

/**
 * The number of an agent's node id (`a3`: 3), or none for an id that is not of the counter form or
 * has another kind's letter: such a node cannot be put back under its id, since a registry only
 * adopts an agent's id with the agent's letter. Numbers are compared, not texts, since `a3` and `x3`
 * are one node's id.
 */
function agentCounterOf(id: NodeId): number | undefined {
  const counter = counterOfNodeId(id);

  return counter !== undefined && nodeIdTextFor({ kind: 'agent', counter }) === id
    ? counter
    : undefined;
}

/**
 * Every session of a stored tree as its newest node leaves it. `agents` are the agent nodes the tree
 * channel ever held (`ResumedTree.agents`), not the tree's own nodes: the tree is bounded and drops
 * an old ended node, so a session could vanish from it. A session can be several nodes: a conversation
 * stored by an earlier release gave the main session a new node on each reopen and kept its id, so
 * the nodes are grouped by session id, the
 * session standing where its first node does and reading as its last. A node's parent is a node,
 * of whichever life, and is resolved to the session that node was, wherever it stands in `agents`
 * (a channel that starts mid-way may show a child before its parent); a node whose parent is not
 * among the nodes, or whose parents lead back to itself, is not put back (`lost`). A node with no
 * session id was written before the id was: a main one is the main session, a sub-agent is not put
 * back (`lost`), nor is anything under one, since the tree cannot say which history it had. The
 * live sessions come parents first (`parentsFirst`: the order their nodes appeared in, but a parent
 * before its children), so a restore never meets a child before its parent.
 *
 * Released sessions are the ones `released` names (each as its node says, or as the entry says when
 * it has no node), and every live session whose parent is released, as the registry would have
 * released it with its parent: a release writes the parent's entry before its children's, so a crash
 * between them leaves children with none.
 */
export function sessionsOfTree(params: {
  agents: readonly AgentNode[];
  released: readonly ReleasedSession[];
  freshMainId: () => SessionId;
  /** `ResumedTree.stateSince`: without it no session has an idle time. */
  stateSince?: ReadonlyMap<NodeId, number> | undefined;
}): TreeSessions {
  const { agents } = params;
  const mainId = mainSessionId({ agents, fresh: params.freshMainId });
  const sessionIdOf = new Map<NodeId, SessionId>();
  const latest = new Map<SessionId, AgentNode>();
  const nodesOf = new Map<SessionId, NodeId[]>();

  for (const node of agents) {
    const id = node.sessionId ?? (node.parent === undefined ? mainId : undefined);

    if (id === undefined) continue;

    sessionIdOf.set(node.id, id);
    latest.set(id, node);
    nodesOf.set(id, [node.id, ...(nodesOf.get(id) ?? [])]);
  }

  const infos = infosOf({ latest, sessionIdOf });
  const releasedIds = new Set(params.released.map(({ id }) => id));
  const releasedInfos = params.released.map(
    (release) =>
      infos.get(release.id) ??
      releasedStub({
        release,
        parent: release.parentId === undefined ? undefined : infos.get(release.parentId),
      }),
  );

  releasedInfos.push(...releasedWithParent({ infos, releasedIds }));

  const live = parentsFirst([...infos.values()].filter(({ id }) => !releasedIds.has(id)));
  const openNodes = openNodesOf({
    infos: new Map(live.map((info) => [info.id, info])),
    latest,
    sessionIdOf,
    releasedIds,
  });

  return {
    sessions: live,
    released: releasedInfos,
    nodesOf: new Map(live.map(({ id }) => [id, nodesOf.get(id) ?? []])),
    openNodes,
    idleSince: idleSinceOf({ openNodes, latest, stateSince: params.stateSince }),
    // A session the release entry puts back is not lost, whatever its node held.
    lost:
      agents.filter((node) => !sessionIdOf.has(node.id)).length +
      [...latest.keys()].filter((id) => !infos.has(id) && !releasedIds.has(id)).length,
  };
}
