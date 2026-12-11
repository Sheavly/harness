import { describe, expect, it } from 'vitest';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import type { AgentNodeView as Node } from '../../nodes/nodes.types.js';
import { sessionsOfTree } from '../tree-sessions.utils.js';

const session = (name: string) => sessionIdSchema.parse(name);
const FRESH = session('fresh-main');

/** An agent node as the tree holds it: `session` is its session id, none for one stored before. */
function agent(params: {
  id: string;
  session?: string;
  parent?: string;
  state?: 'running' | 'idle' | 'completed' | 'lost';
}): Node {
  const { id, parent, state = 'completed' } = params;

  return {
    kind: 'agent',
    id: nodeIdSchema.parse(id),
    title: `title ${id}`,
    state,
    startedAt: 1,
    ...(state === 'completed' || state === 'lost' ? { endedAt: 2 } : {}),
    ...(state === 'completed' ? { lastOutcome: 'completed' as const } : {}),
    ...(params.session !== undefined && { sessionId: session(params.session) }),
    ...(parent !== undefined && {
      parent: nodeIdSchema.parse(parent),
      spawnedBy: callIdSchema.parse(`call-${id}`),
    }),
  };
}

const released = (...ids: string[]) => ids.map((id) => ({ id: session(id), startedAt: 1 }));

function restored(params: {
  nodes: Node[];
  released?: { id: SessionId; parentId?: SessionId; startedAt: number }[];
  stateSince?: ReadonlyMap<NodeId, number>;
}) {
  return sessionsOfTree({
    agents: params.nodes,
    stateSince: params.stateSince,
    released: params.released ?? [],
    freshMainId: () => FRESH,
  });
}

const ids = (sessions: readonly { id: SessionId }[]) => sessions.map(({ id }) => id);

describe('the sessions of a stored tree', () => {
  it('are its agent nodes by session id, a parent before the sessions it started, with depth and root', () => {
    const { sessions, lost } = restored({
      nodes: [
        agent({ id: 'a1', session: 'main', state: 'idle' }),
        agent({ id: 'a2', session: 'child', parent: 'a1' }),
        agent({ id: 'a3', session: 'grandchild', parent: 'a2' }),
      ],
    });

    expect(ids(sessions)).toEqual(['main', 'child', 'grandchild']);
    expect(sessions[2]).toMatchObject({
      parentId: 'child',
      rootId: 'main',
      depth: 3,
      state: 'completed',
    });
    expect(lost).toBe(0);
  });

  it('read a session that is several nodes as its newest, standing where its first stands (the main session of a reopened conversation)', () => {
    const { sessions, nodesOf } = restored({
      nodes: [
        agent({ id: 'a1', session: 'main', state: 'lost' }),
        agent({ id: 'a2', session: 'child', parent: 'a1' }),
        agent({ id: 'a3', session: 'main', state: 'idle' }),
        agent({ id: 'a4', session: 'later', parent: 'a3' }),
      ],
    });

    expect(ids(sessions)).toEqual(['main', 'child', 'later']);
    expect(sessions[0]).toMatchObject({ state: 'idle' });
    // The child names the first life's node as its parent: it still hangs from the main session.
    expect(sessions[1]).toMatchObject({ parentId: 'main', depth: 2 });
    expect(sessions[2]).toMatchObject({ parentId: 'main', depth: 2 });
    expect(nodesOf.get(session('main'))).toEqual(['a3', 'a1']);
  });

  it('release the sessions the tree recorded, and no others', () => {
    const { sessions, released: gone } = restored({
      nodes: [
        agent({ id: 'a1', session: 'main', state: 'idle' }),
        agent({ id: 'a2', session: 'old', parent: 'a1' }),
        agent({ id: 'a3', session: 'kept', parent: 'a1' }),
      ],
      released: released('old'),
    });

    expect(ids(sessions)).toEqual(['main', 'kept']);
    expect(ids(gone)).toEqual(['old']);
  });

  it('release what hangs from a released session though the tree recorded nothing for it, as far down as it goes', () => {
    const { sessions, released: gone } = restored({
      nodes: [
        agent({ id: 'a1', session: 'main', state: 'idle' }),
        agent({ id: 'a2', session: 'parent', parent: 'a1' }),
        agent({ id: 'a3', session: 'child', parent: 'a2', state: 'running' }),
        agent({ id: 'a4', session: 'grandchild', parent: 'a3', state: 'running' }),
        agent({ id: 'a5', session: 'sibling', parent: 'a1' }),
      ],
      released: released('parent'),
    });

    expect(ids(sessions)).toEqual(['main', 'sibling']);
    expect(ids(gone)).toEqual(['parent', 'child', 'grandchild']);
  });

  it('give the main node of a conversation stored before the id a fresh one, and leave its sub-agents out as lost', () => {
    const { sessions, lost, nodesOf } = restored({
      nodes: [
        agent({ id: 'a1', state: 'lost' }),
        agent({ id: 'a2', parent: 'a1' }),
        agent({ id: 'a3', state: 'idle' }),
        agent({ id: 'a4', session: 'newer', parent: 'a3' }),
      ],
    });

    expect(ids(sessions)).toEqual([FRESH, 'newer']);
    expect(nodesOf.get(FRESH)).toEqual(['a3', 'a1']);
    // The sub-agent with no id is lost; the one that has one hangs from the main session.
    expect(lost).toBe(1);
    expect(sessions[1]).toMatchObject({ parentId: FRESH });
  });

  it('leave out a sub-agent whose parent is not a session that can be put back, and what hangs from it', () => {
    const { sessions, lost } = restored({
      nodes: [
        agent({ id: 'a1', session: 'main', state: 'idle' }),
        agent({ id: 'a2', parent: 'a1' }),
        agent({ id: 'a3', session: 'under-lost', parent: 'a2' }),
        agent({ id: 'a4', session: 'fine', parent: 'a1' }),
      ],
    });

    expect(ids(sessions)).toEqual(['main', 'fine']);
    expect(lost).toBe(2);
  });

  it('put back a released session that has no node from what its release says: it is released, with its parent and start, and not lost', () => {
    const {
      sessions,
      released: gone,
      lost,
    } = restored({
      nodes: [
        agent({ id: 'a1', session: 'main', state: 'idle' }),
        agent({ id: 'a2', session: 'kept', parent: 'a1' }),
      ],
      released: [
        { id: session('nodeless'), parentId: session('kept'), startedAt: 7 },
        { id: session('nodeless-main'), startedAt: 8 },
      ],
    });

    expect(ids(sessions)).toEqual(['main', 'kept']);
    expect(ids(gone)).toEqual(['nodeless', 'nodeless-main']);
    expect(gone[0]).toMatchObject({
      parentId: 'kept',
      rootId: 'main',
      depth: 3,
      startedAt: 7,
      state: 'interrupted',
    });
    expect(gone[1]).toMatchObject({ rootId: 'nodeless-main', depth: 1, startedAt: 8 });
    expect(lost).toBe(0);
  });

  it('put back a child first seen before its parent, whatever the order of the nodes', () => {
    const { sessions, lost } = restored({
      nodes: [
        agent({ id: 'a1', session: 'main', state: 'idle' }),
        agent({ id: 'a3', session: 'early', parent: 'a2' }),
        agent({ id: 'a2', session: 'late', parent: 'a1' }),
      ],
    });

    // `late` is `early`'s parent, so it comes first whatever the order the nodes appeared in.
    expect(ids(sessions)).toEqual(['main', 'late', 'early']);
    expect(sessions[2]).toMatchObject({ parentId: 'late', rootId: 'main', depth: 3 });
    expect(lost).toBe(0);
  });

  it('release a grandchild of a released session though the nodes stand grandchild first', () => {
    const {
      sessions,
      released: gone,
      lost,
    } = restored({
      nodes: [
        agent({ id: 'a4', session: 'grandchild', parent: 'a3', state: 'running' }),
        agent({ id: 'a3', session: 'child', parent: 'a2', state: 'running' }),
        agent({ id: 'a2', session: 'parent', parent: 'a1' }),
        agent({ id: 'a1', session: 'main', state: 'idle' }),
      ],
      released: released('parent'),
    });

    expect(ids(sessions)).toEqual(['main']);
    expect(ids(gone)).toEqual(['parent', 'grandchild', 'child']);
    expect(lost).toBe(0);
  });

  it('end on a parent cycle and count its members, and what hangs from them, as lost', () => {
    const { sessions, lost } = restored({
      nodes: [
        agent({ id: 'a1', session: 'main', state: 'idle' }),
        agent({ id: 'a2', session: 'one', parent: 'a3' }),
        agent({ id: 'a3', session: 'two', parent: 'a2' }),
        agent({ id: 'a4', session: 'under', parent: 'a3' }),
        agent({ id: 'a5', session: 'self', parent: 'a5' }),
      ],
    });

    expect(ids(sessions)).toEqual(['main']);
    expect(lost).toBe(4);
  });
});

describe('the sessions a reopen goes on with', () => {
  const openNodes = (nodes: Node[], gone: string[] = []) =>
    [...restored({ nodes, released: released(...gone) }).openNodes].map(
      ([id, node]) => `${id}=${node}`,
    );

  it('are the sessions whose newest node is open, the main session included, under the node each had', () => {
    expect(
      openNodes([
        agent({ id: 'a1', session: 'main', state: 'idle' }),
        agent({ id: 'a2', session: 'running', parent: 'a1', state: 'running' }),
        agent({ id: 'a3', session: 'idle', parent: 'a1', state: 'idle' }),
        agent({ id: 'a4', session: 'ended', parent: 'a1' }),
      ]),
    ).toEqual(['main=a1', 'running=a2', 'idle=a3']);
  });

  it('say since when each idle one has been idle, by its newest node, and say nothing of a running one, an ended one or one with no stored time', () => {
    const nodeId = (id: string) => nodeIdSchema.parse(id);
    const { idleSince } = restored({
      nodes: [
        agent({ id: 'a1', session: 'main', state: 'idle' }),
        agent({ id: 'a2', session: 'idle', parent: 'a1', state: 'idle' }),
        agent({ id: 'a3', session: 'running', parent: 'a1', state: 'running' }),
        agent({ id: 'a4', session: 'ended', parent: 'a1' }),
        agent({ id: 'a5', session: 'untimed', parent: 'a1', state: 'idle' }),
      ],
      stateSince: new Map([
        [nodeId('a1'), 10],
        [nodeId('a2'), 20],
        [nodeId('a3'), 30],
        [nodeId('a4'), 40],
      ]),
    });

    expect([...idleSince]).toEqual([
      ['main', 10],
      ['idle', 20],
    ]);
  });

  it('say no time without the stored times', () => {
    expect(
      restored({ nodes: [agent({ id: 'a1', session: 'main', state: 'idle' })] }).idleSince.size,
    ).toBe(0);
  });

  it('go on with a sub-agent under a sub-agent that goes on, and leave out one under a sub-agent that ended', () => {
    expect(
      openNodes([
        agent({ id: 'a1', session: 'main', state: 'idle' }),
        agent({ id: 'a2', session: 'parent', parent: 'a1', state: 'idle' }),
        agent({ id: 'a3', session: 'child', parent: 'a2', state: 'idle' }),
        agent({ id: 'a4', session: 'done', parent: 'a1' }),
        agent({ id: 'a5', session: 'orphan', parent: 'a4', state: 'idle' }),
      ]),
    ).toEqual(['main=a1', 'parent=a2', 'child=a3']);
  });

  it('leave out the sub-agents of a conversation stored before a reopen kept its nodes: they hang from a node that was lost', () => {
    // The first life's main node was lost and the second life's is the live one: the child's stored
    // parent is the first, so it is not the node its parent session goes on with.
    expect(
      openNodes([
        agent({ id: 'a1', session: 'main', state: 'lost' }),
        agent({ id: 'a2', session: 'child', parent: 'a1', state: 'idle' }),
        agent({ id: 'a3', session: 'main', state: 'idle' }),
      ]),
    ).toEqual(['main=a3']);
  });

  it('leave out the main session whose newest node ended: a conversation closed before a reopen kept its main node open', () => {
    expect(
      openNodes([
        agent({ id: 'a1', session: 'main' }),
        agent({ id: 'a2', session: 'child', parent: 'a1', state: 'idle' }),
      ]),
    ).toEqual([]);
  });

  it('leave out a session whose node id is another open session’s, so one node id is never given twice', () => {
    expect(
      openNodes([
        agent({ id: 'a1', session: 'main', state: 'idle' }),
        agent({ id: 'a2', session: 'first', parent: 'a1', state: 'idle' }),
        agent({ id: 'a2', session: 'second', parent: 'a1', state: 'idle' }),
      ]),
    ).toEqual(['main=a1', 'first=a2']);
  });

  it.each(['x2', 'c2', 'a0', 'a02', '3f2b8c1e-5d4a-4e7b-9c0d-1a2b3c4d5e6f'])(
    'leave out a session whose node id %s is not an agent’s counter id, and what hangs from it',
    (id) => {
      expect(
        openNodes([
          agent({ id: 'a1', session: 'main', state: 'idle' }),
          agent({ id, session: 'odd', parent: 'a1', state: 'idle' }),
          agent({ id: 'a5', session: 'under', parent: id, state: 'idle' }),
        ]),
      ).toEqual(['main=a1']);
    },
  );

  it('leave out a session deeper than the depth a session may have, and what hangs from it', () => {
    expect(
      openNodes([
        agent({ id: 'a1', session: 'main', state: 'idle' }),
        agent({ id: 'a2', session: 'one', parent: 'a1', state: 'idle' }),
        agent({ id: 'a3', session: 'two', parent: 'a2', state: 'idle' }),
        agent({ id: 'a4', session: 'three', parent: 'a3', state: 'idle' }),
        agent({ id: 'a5', session: 'four', parent: 'a4', state: 'idle' }),
      ]),
    ).toEqual(['main=a1', 'one=a2', 'two=a3']);
  });

  it('leave out a node written before the session id, and a session that was released', () => {
    expect(
      openNodes(
        [
          agent({ id: 'a1', state: 'idle' }),
          agent({ id: 'a2', session: 'gone', parent: 'a1', state: 'idle' }),
        ],
        ['gone'],
      ),
    ).toEqual([]);
  });
});
