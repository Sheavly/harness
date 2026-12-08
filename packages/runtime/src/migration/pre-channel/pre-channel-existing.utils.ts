import type { ChannelEntry } from '@sheavly/core/store/store.types';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import type { SessionId, SessionInfo } from '@sheavly/protocol/session/session.types';
import { PreChannelError } from '../../errors/pre-channel.errors.js';
import {
  agentNodeEntry,
  sessionReleasedEntry,
  treeOpenedEntry,
} from '../../nodes/tree-channel-entries.utils.js';
import type { AgentChannel } from './pre-channel-existing.types.js';
import { agentNode, endOfStoredSession } from './pre-channel-nodes.utils.js';
import type { SessionFallback } from './pre-channel.types.js';

/** A node the tree is to hold: the session it is a life of, the id of its channel and its parent. */
type PlannedNode = { session: SessionInfo; id: NodeId; parent: NodeId | undefined };

/** What ties a session to the channel of its node: when it started and the call that started it. */
const startKey = (params: { startedAt: number; call: string | undefined }): string =>
  `${String(params.startedAt)}:${params.call ?? ''}`;

const callOf = (session: SessionInfo): string | undefined =>
  'startedByCall' in session ? session.startedByCall : undefined;

/**
 * The channels that are a life of each session, oldest first: a session's node opens at the time the
 * session started, and with the call that started it, which no other session shares (a session that
 * was put back after a reopen is a node of its own, with the same start). A channel no session
 * matches is not a life of any. Throws a `PreChannelError` (`ambiguous_channels`) when a channel's
 * key is the key of two different sessions (a wrong tree is never repaired, so none is guessed), or
 * when two channels of one session opened at the same time, so their order is not known.
 */
function livesOf(params: {
  sessions: readonly SessionInfo[];
  channels: readonly AgentChannel[];
}): Map<SessionId, AgentChannel[]> {
  const bySession = new Map<string, SessionInfo[]>();

  for (const session of params.sessions) {
    const key = startKey({ startedAt: session.startedAt, call: callOf(session) });
    const held = bySession.get(key) ?? [];

    // A session in both lists (released, then put back) is one session, not two.
    if (!held.some(({ id }) => id === session.id)) bySession.set(key, [...held, session]);
  }

  const lives = new Map<SessionId, AgentChannel[]>();

  for (const channel of params.channels.toSorted((a, b) => a.at - b.at)) {
    const named = bySession.get(
      startKey({ startedAt: channel.startedAt, call: channel.spawnedBy }),
    );
    const [session] = named ?? [];

    if (!session) continue;

    if (named !== undefined && named.length > 1) {
      throw new PreChannelError({ reason: 'ambiguous_channels', channel: channel.id });
    }

    const earlier = lives.get(session.id) ?? [];

    if (earlier.at(-1)?.at === channel.at) {
      throw new PreChannelError({ reason: 'ambiguous_channels', channel: channel.id });
    }

    lives.set(session.id, [...earlier, channel]);
  }

  return lives;
}

/**
 * The nodes of the tree, in the order of `sessions` (the order they started, which has a parent
 * before its children): each session once for each channel that is a life of it, or once under its
 * own id when no channel is (its node never had one). A node's parent is the one its channel named
 * when that is a node of the tree, else the newest life of the session that started it.
 */
function plannedNodes(params: {
  sessions: readonly SessionInfo[];
  lives: ReadonlyMap<SessionId, readonly AgentChannel[]>;
}): PlannedNode[] {
  const { sessions, lives } = params;
  const idsOf = new Map<SessionId, NodeId[]>(
    sessions.map((session) => [
      session.id,
      (lives.get(session.id) ?? [{ id: nodeIdSchema.parse(session.id) }]).map(({ id }) => id),
    ]),
  );
  const known = new Set([...idsOf.values()].flat());

  return sessions.flatMap((session) =>
    (lives.get(session.id) ?? [undefined]).map((life, index) => {
      const own = idsOf.get(session.id)?.[index];
      const named = life?.parent !== undefined && known.has(life.parent) ? life.parent : undefined;
      const starter = 'parentId' in session ? idsOf.get(session.parentId)?.at(-1) : undefined;

      return { session, id: own ?? nodeIdSchema.parse(session.id), parent: named ?? starter };
    }),
  );
}

/**
 * The entries of the tree channel of a conversation that has its agent channels and no tree: the
 * tree opens, then a closed node for each life of each session `sessions` and `released` say (a
 * session that was still running is lost, the main session is closed as a live close leaves an idle
 * one), named by the channel that holds its work, and then a release for each of `released`. The
 * nodes carry their session id, so a reopen restores the same sessions from the channels as it
 * would from the stream. `at` is when the tree is made.
 */
export function existingTreeEntries(params: {
  sessions: readonly SessionInfo[];
  released: readonly SessionInfo[];
  channels: readonly AgentChannel[];
  fallback: SessionFallback;
  at: number;
}): ChannelEntry[] {
  const { sessions, released, channels, fallback, at } = params;
  // The live sessions are in the order they started, a parent first; the released ones are in the
  // order they were released, which may be a child before its parent, so they go by depth.
  const all = [...sessions, ...released.toSorted((a, b) => a.depth - b.depth)];
  const planned = plannedNodes({ sessions: all, lives: livesOf({ sessions: all, channels }) });
  const entries = [treeOpenedEntry({ position: 0, at })];

  for (const { session, id, parent } of planned) {
    const node = agentNode({
      id,
      session: session.id,
      parent,
      info: session,
      startedAt: session.startedAt,
      fallback,
      state: 'running',
      end: endOfStoredSession({ info: session, at }),
    });

    entries.push(agentNodeEntry({ type: 'node_closed', node, position: entries.length, at }));
  }

  for (const session of released) {
    const { id, startedAt } = session;
    const parentId = 'parentId' in session ? { parentId: session.parentId } : {};

    entries.push(
      sessionReleasedEntry({
        session: { id, startedAt, ...parentId },
        position: entries.length,
        at,
      }),
    );
  }

  return entries;
}
