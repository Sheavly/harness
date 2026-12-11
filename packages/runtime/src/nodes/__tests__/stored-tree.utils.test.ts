import { describe, expect, it } from 'vitest';
import { MAX_TREE_NODES } from '@sheavly/protocol/node/node.constants';
import type { TreeChannelEntry } from '@sheavly/protocol/tree/tree.types';
import { treeChannelEntrySchema } from '@sheavly/protocol/tree/tree.validator';
import { emptyStoredTree, foldStoredTree } from '../stored-tree.utils.js';

let position = 0;

/** An entry of the tree channel, as the contract parses it. */
function entry(body: Record<string, unknown>): TreeChannelEntry {
  position += 1;

  return treeChannelEntrySchema.parse({
    channel: 'tree',
    cursor: `s${String(position)}`,
    at: position,
    ...body,
  });
}

const agentNode = (params: { id: string; session?: string; parent?: string; state?: string }) => ({
  kind: 'agent',
  id: params.id,
  title: `title ${params.id}`,
  state: params.state ?? 'running',
  startedAt: 1,
  ...(params.state === 'completed' && { endedAt: 2, lastOutcome: 'completed' }),
  ...(params.session !== undefined && { sessionId: params.session }),
  ...(params.parent !== undefined && { parent: params.parent, spawnedBy: `call-${params.id}` }),
});

const commandNode = (id: string) => ({
  kind: 'command',
  id,
  title: id,
  state: 'completed',
  startedAt: 1,
  endedAt: 2,
  command: 'work',
  description: 'work',
  output: '',
});

const fold = (entries: readonly TreeChannelEntry[]) =>
  entries.reduce((view, each) => foldStoredTree({ view, entry: each }), emptyStoredTree());

describe('the stored tree a reopen folds from the tree channel', () => {
  it('keeps each agent node as its newest entry left it, where it first appeared: a session of several nodes is several', () => {
    const { agents } = fold([
      entry({ type: 'node_opened', node: agentNode({ id: 'a1', session: 'main' }) }),
      entry({ type: 'node_opened', node: agentNode({ id: 'a2', session: 'child', parent: 'a1' }) }),
      entry({
        type: 'node_closed',
        node: agentNode({ id: 'a2', session: 'child', parent: 'a1', state: 'completed' }),
      }),
      entry({ type: 'node_opened', node: agentNode({ id: 'a3', session: 'main' }) }),
      entry({
        type: 'node_updated',
        node: agentNode({ id: 'a1', session: 'main', state: 'idle' }),
      }),
    ]);

    expect([...agents.values()].map(({ id, state }) => `${id} ${state}`)).toEqual([
      'a1 idle',
      'a2 completed',
      'a3 running',
    ]);
  });

  it('keeps the time each agent took its current state: a change of state moves it, a title or status change and a command do not', () => {
    const idleChild = agentNode({ id: 'a2', session: 'child', parent: 'a1', state: 'idle' });
    const entries = [
      entry({ type: 'node_opened', node: agentNode({ id: 'a1', session: 'main' }) }),
      entry({ type: 'node_opened', node: agentNode({ id: 'a2', session: 'child', parent: 'a1' }) }),
      entry({ type: 'node_updated', node: idleChild }),
      entry({ type: 'node_updated', node: { ...idleChild, status: 'waiting' } }),
      entry({ type: 'node_closed', node: commandNode('c1') }),
      entry({
        type: 'node_updated',
        node: agentNode({ id: 'a1', session: 'main', state: 'idle' }),
      }),
      entry({ type: 'node_updated', node: agentNode({ id: 'a1', session: 'main' }) }),
    ];
    const { stateSince } = fold(entries);

    // a2 went idle at its third entry and its status change moved nothing; a1 ran again at its last.
    expect([...stateSince]).toEqual([
      ['a1', entries[6]?.at],
      ['a2', entries[2]?.at],
    ]);
  });

  it('keeps every release as it was written, with its parent and start, and a session that has no node too', () => {
    const { released, agents } = fold([
      entry({
        type: 'session_released',
        sessionId: 'nodeless',
        parentSessionId: 'main',
        startedAt: 4,
      }),
      entry({ type: 'session_released', sessionId: 'other', startedAt: 5 }),
    ]);

    expect(released).toEqual([
      { id: 'nodeless', parentId: 'main', startedAt: 4 },
      { id: 'other', parentId: undefined, startedAt: 5 },
    ]);
    expect(agents.size).toBe(0);
  });

  it('folds into one map and one list, so the work is linear in the entries and not a copy of every agent per entry', () => {
    const start = emptyStoredTree();
    const agentCount = 5000;
    const entries = Array.from({ length: 4 * agentCount }, (_, index) => {
      const id = `a${String(index % agentCount)}`;
      const type = index < agentCount ? 'node_opened' : 'node_updated';

      return entry({ type, node: agentNode({ id, session: `s-${id}`, state: 'idle' }) });
    });
    const released = Array.from({ length: 1000 }, (_, index) =>
      entry({ type: 'session_released', sessionId: `r${String(index)}`, startedAt: index }),
    );
    const view = [...entries, ...released].reduce(
      (folded, each) => foldStoredTree({ view: folded, entry: each }),
      start,
    );

    expect(view.agents).toBe(start.agents);
    expect(view.released).toBe(start.released);
    expect(view.stateSince).toBe(start.stateSince);
    expect(view.stateSince.size).toBe(agentCount);
    expect(view.agents.size).toBe(agentCount);
    expect(view.released).toHaveLength(1000);
    expect([...view.agents.keys()].slice(0, 2)).toEqual(['a0', 'a1']);
  });

  it('keeps an old ended agent the bounded tree drops for the commands after it', () => {
    const commands = Array.from({ length: MAX_TREE_NODES + 100 }, (_, index) =>
      entry({ type: 'node_closed', node: commandNode(`c${String(index)}`) }),
    );
    const view = fold([
      entry({ type: 'node_opened', node: agentNode({ id: 'a1', session: 'main' }) }),
      entry({ type: 'node_opened', node: agentNode({ id: 'a2', session: 'old', parent: 'a1' }) }),
      entry({
        type: 'node_closed',
        node: agentNode({ id: 'a2', session: 'old', parent: 'a1', state: 'completed' }),
      }),
      ...commands,
    ]);

    expect(view.tree.nodes).toHaveLength(MAX_TREE_NODES);
    expect(view.tree.nodes.some(({ id }) => id === 'a2')).toBe(false);
    expect([...view.agents.values()].map(({ id }) => id)).toEqual(['a1', 'a2']);
  });
});
