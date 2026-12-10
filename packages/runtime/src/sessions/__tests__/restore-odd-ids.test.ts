import { describe, expect, it } from 'vitest';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { MAX_TREE_NODES } from '@sheavly/protocol/node/node.constants';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import type { SessionInfo } from '@sheavly/protocol/session/session.types';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import { NodeIds } from '../../nodes/node-ids.service.js';
import { NodeRegistry } from '../../nodes/node-registry.service.js';
import { SessionRegistry } from '../sessions.service.js';

const session = (name: string) => sessionIdSchema.parse(name);
const node = (name: string) => nodeIdSchema.parse(name);

type Stored = {
  id: string;
  parent?: string;
  /** How far below the main session it is, 2 for a sub-agent of it (the default). */
  depth?: number;
  /** `completed` is an ended session with no `endedAt`, which its node refuses as inconsistent. */
  state?: 'idle' | 'completed';
  outcome?: 'completed' | 'interrupted';
};

/** A stored idle session: `outcome` is how its last run ended, none for one that names none. */
function stored(params: Stored): SessionInfo {
  const base = {
    id: session(params.id),
    title: params.id,
    state: params.state ?? ('idle' as const),
    startedAt: 1,
    ...(params.outcome && { lastOutcome: params.outcome }),
  };

  if (params.parent === undefined) return { ...base, rootId: session(params.id), depth: 1 };

  return {
    ...base,
    parentId: session(params.parent),
    startedByCall: callIdSchema.parse(`call-${params.id}`),
    rootId: session('main'),
    depth: params.depth ?? 2,
  };
}

/** The registry a reopen makes when the counter had issued `issued` numbers. */
function reopened(params: {
  issued: number;
  sessions: Stored[];
  openNodes: [string, string][];
  /** The nodes registry the sessions are put back into, when it already holds nodes. */
  nodes?: NodeRegistry;
}) {
  return new SessionRegistry({
    resume: {
      sessions: params.sessions.map(stored),
      lastTokens: [],
      openNodes: new Map(params.openNodes.map(([id, nodeId]) => [session(id), node(nodeId)])),
    },
    nodes: params.nodes ?? new NodeRegistry({ ids: new NodeIds(params.issued) }),
  });
}

const MAIN: Stored = { id: 'main', outcome: 'completed' };

describe('a reopen whose stored node ids cannot all be kept', () => {
  it('ends a sub-agent whose node id the counter never issued, and what hangs from it, and never throws', () => {
    const registry = reopened({
      issued: 3,
      sessions: [
        MAIN,
        { id: 'past', parent: 'main', outcome: 'completed' },
        { id: 'under', parent: 'past', outcome: 'completed' },
        { id: 'fine', parent: 'main', outcome: 'completed' },
      ],
      openNodes: [
        ['main', 'a1'],
        ['past', 'a9'],
        ['under', 'a2'],
        ['fine', 'a3'],
      ],
    });

    expect(registry.nodeIdOf(session('main'))).toBe('a1');
    expect(registry.nodeIdOf(session('fine'))).toBe('a3');
    expect(registry.get(session('past'))).toMatchObject({ state: 'completed' });
    expect(registry.get(session('under'))).toMatchObject({ state: 'completed' });
    expect(registry.takeRestoredAgents().map(({ id }) => id)).toEqual(['fine']);
  });

  it('ends a sub-agent whose node id a live node has already', () => {
    const registry = reopened({
      issued: 3,
      sessions: [
        MAIN,
        { id: 'one', parent: 'main', outcome: 'completed' },
        { id: 'two', parent: 'main', outcome: 'completed' },
      ],
      openNodes: [
        ['main', 'a1'],
        ['one', 'a2'],
        ['two', 'a2'],
      ],
    });

    expect(registry.nodeIdOf(session('one'))).toBe('a2');
    expect(registry.get(session('two'))).toMatchObject({ state: 'completed' });
    expect(registry.takeRestoredAgents().map(({ id }) => id)).toEqual(['one']);
  });

  it('gives the main session a new node when its id is refused, and ends the sub-agents under it', () => {
    const registry = reopened({
      issued: 3,
      sessions: [MAIN, { id: 'child', parent: 'main', outcome: 'completed' }],
      openNodes: [
        ['main', 'x2'],
        ['child', 'a3'],
      ],
    });

    expect(registry.restoredMain()).toMatchObject({ id: 'main' });
    expect(registry.get(session('main'))).toMatchObject({ state: 'idle' });
    expect(registry.nodeIdOf(session('main'))).not.toBe('x2');
    expect(registry.get(session('child'))).toMatchObject({ state: 'completed' });
    expect(registry.takeRestoredAgents()).toEqual([]);
  });
});

describe('a reopen whose stored sessions are odd', () => {
  it('puts back a child listed before its parent, without throwing', () => {
    const registry = reopened({
      issued: 2,
      sessions: [{ id: 'child', parent: 'main', outcome: 'completed' }, MAIN],
      openNodes: [
        ['main', 'a1'],
        ['child', 'a2'],
      ],
    });

    expect(registry.get(session('child'))).toMatchObject({ parentId: 'main', state: 'idle' });
    expect(registry.nodeIdOf(session('child'))).toBe('a2');
    expect(registry.takeRestoredAgents().map(({ id }) => id)).toEqual(['child']);
  });

  it('puts back a grandchild listed before its parent and the parent before the main session', () => {
    const registry = reopened({
      issued: 3,
      sessions: [
        { id: 'grandchild', parent: 'child', depth: 3, outcome: 'completed' },
        { id: 'child', parent: 'main', outcome: 'completed' },
        MAIN,
      ],
      openNodes: [
        ['main', 'a1'],
        ['child', 'a2'],
        ['grandchild', 'a3'],
      ],
    });

    expect(registry.get(session('grandchild'))).toMatchObject({ parentId: 'child', depth: 3 });
    expect(registry.takeRestoredAgents().map(({ id }) => id)).toEqual(['child', 'grandchild']);
  });

  it('leaves out a session whose parent was never stored, and what hangs from it, without throwing', () => {
    const registry = reopened({
      issued: 3,
      sessions: [
        MAIN,
        { id: 'orphan', parent: 'ghost', outcome: 'completed' },
        { id: 'under', parent: 'orphan', depth: 3, outcome: 'completed' },
      ],
      openNodes: [['main', 'a1']],
    });

    expect(registry.get(session('main'))).toMatchObject({ state: 'idle' });
    expect(registry.get(session('orphan'))).toBeUndefined();
    expect(registry.get(session('under'))).toBeUndefined();
  });

  it('leaves out the sessions that do not fit when the registry holds as many nodes as it may, without throwing', () => {
    const nodes = new NodeRegistry({ ids: new NodeIds(0) });

    // The tree's snapshot holds this many nodes, ended ones included: one more is refused.
    for (let held = 0; held < MAX_TREE_NODES; held += 1) {
      nodes.open({ kind: 'command', title: 'x' });
    }

    const registry = reopened({
      issued: 0,
      nodes,
      sessions: [MAIN, { id: 'child', parent: 'main', outcome: 'completed' }],
      openNodes: [],
    });

    expect(registry.get(session('main'))).toBeUndefined();
    expect(registry.get(session('child'))).toBeUndefined();
    expect(registry.restoredMain()).toBeUndefined();
  });

  it('leaves out a session whose pieces contradict each other, without throwing, and keeps the rest', () => {
    const registry = reopened({
      issued: 3,
      sessions: [
        MAIN,
        { id: 'broken', parent: 'main', state: 'completed', outcome: 'completed' },
        { id: 'under', parent: 'broken', depth: 3, outcome: 'completed' },
        { id: 'fine', parent: 'main', outcome: 'completed' },
      ],
      openNodes: [],
    });

    expect(registry.get(session('broken'))).toBeUndefined();
    expect(registry.get(session('under'))).toBeUndefined();
    expect(registry.get(session('fine'))).toMatchObject({ state: 'completed' });
  });
});

describe('a reopened session that was idle with no outcome', () => {
  it('comes back interrupted, as a run that was cut off does, and agrees with its node', () => {
    const registry = reopened({
      issued: 2,
      sessions: [{ id: 'main' }, { id: 'child', parent: 'main' }],
      openNodes: [
        ['main', 'a1'],
        ['child', 'a2'],
      ],
    });

    for (const id of ['main', 'child'].map(session)) {
      const nodeId = registry.nodeIdOf(id) ?? '';

      expect(registry.get(id)).toMatchObject({ state: 'idle', lastOutcome: 'interrupted' });
      expect(registry.nodes.get(node(nodeId))).toMatchObject({
        state: 'idle',
        lastOutcome: 'interrupted',
      });
    }
  });
});
