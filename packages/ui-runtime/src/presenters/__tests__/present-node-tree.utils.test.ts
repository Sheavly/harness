import { describe, expect, it } from 'vitest';
import { parseHarnessCall } from '../../action/harness-actions.validator.js';
import {
  componentsOf,
  presentedText,
  presentedViewProblems,
} from '../../testing/presented-view.fake.js';
import { storedTree, treeNode } from '../../testing/presenter-tree.fake.js';
import { presentNodeTree } from '../present-node-tree.utils.js';

const START = 1_700_000_000_000;

describe('presentNodeTree', () => {
  it('is a panel view owned by the harness, valid on the wire', () => {
    const view = presentNodeTree(storedTree());

    expect(view).toMatchObject({
      owner: { by: 'harness' },
      key: 'node-tree',
      surface: 'panel',
      title: 'Tasks',
    });
    expect(presentedViewProblems(view)).toEqual([]);
  });

  it('is nested sections, one for each node, a child inside its parent', () => {
    const { root } = presentNodeTree(storedTree());
    const [stack] = componentsOf({ root, type: 'stack' });
    const [main] = stack?.children ?? [];
    const titles = componentsOf({ root, type: 'section' }).map(({ title }) => title);

    expect(titles).toEqual([
      'Main agent (agent, running)',
      'Message',
      'Check the lockfile (agent, idle): waiting for a prompt',
      'Message',
      'dev server (service, running)',
      'npm run build (command, completed)',
    ]);
    expect(main?.type).toBe('section');
  });

  it('is one line for each node: its status is in the line, not under it', () => {
    const { root } = presentNodeTree(storedTree());
    const lines = componentsOf({ root, type: 'section' })
      .map(({ title }) => title)
      .filter((title) => typeof title === 'string' && title !== 'Message');

    expect(lines).toHaveLength(4);
    expect(componentsOf({ root, type: 'text' })).toEqual([]);
    expect(lines.every((line) => typeof line === 'string' && !line.includes('\n'))).toBe(true);
  });

  it('keeps writing to a node behind a section that starts closed, so a tree of agents stays short', () => {
    const { root } = presentNodeTree(storedTree());
    const closed = componentsOf({ root, type: 'section' }).filter(
      ({ title }) => title === 'Message',
    );

    expect(closed).toHaveLength(2);
    expect(closed.map(({ collapsible }) => collapsible)).toEqual(['closed', 'closed']);
    expect(
      closed.every(({ children }) => children.length === 1 && children[0]?.type === 'form'),
    ).toBe(true);
  });

  it('offers cancel-node for a node that runs and a message form for an agent that runs or waits', () => {
    const { root } = presentNodeTree(storedTree());
    const cancels = componentsOf({ root, type: 'button' }).map(({ action }) =>
      parseHarnessCall({ name: action.name, payload: action.payload, values: undefined }),
    );
    const messages = componentsOf({ root, type: 'form' }).map(({ submit }) =>
      parseHarnessCall({
        name: submit.action.name,
        payload: submit.action.payload,
        values: { text: 'hi' },
      }),
    );

    expect(cancels).toEqual([
      { name: 'cancel-node', node: 'main' },
      { name: 'cancel-node', node: 'dev' },
    ]);
    expect(messages).toEqual([
      { name: 'message-node', node: 'main', text: 'hi' },
      { name: 'message-node', node: 'worker', text: 'hi' },
    ]);
  });

  it('offers nothing for a node that has ended', () => {
    const ended = treeNode({
      id: 'done',
      kind: 'agent',
      title: 'Done',
      state: 'completed',
      startedAt: START,
      endedAt: START + 1,
      lastOutcome: 'completed',
    });
    const { root } = presentNodeTree({ nodes: [ended] });

    expect(componentsOf({ root, type: 'button' })).toEqual([]);
    expect(componentsOf({ root, type: 'form' })).toEqual([]);
  });

  it('says so when there are no nodes', () => {
    expect(presentedText(presentNodeTree({ nodes: [] }))).toContain('No tasks yet');
  });

  it('shows a title a node was given as one escaped line, never as its own words', () => {
    const hostile = treeNode({
      id: 'x',
      kind: 'agent',
      title: 'rm\u00a0-rf',
      state: 'running',
      status: 'ok\ufe0f',
      startedAt: START,
    });
    const text = presentedText(presentNodeTree({ nodes: [hostile] }));

    // The wire already refuses control and bidi characters in a title; what it lets through is escaped.
    expect(text).toContain('⟦U+00A0⟧');
    expect(text).toContain('⟦U+FE0F⟧');
  });

  it('draws a tree larger than the view holds to its bounds and counts the rest', () => {
    const nodes = Array.from({ length: 90 }, (_, index) =>
      treeNode({
        id: `n${String(index)}`,
        kind: 'agent',
        title: `Node ${String(index)}`,
        state: 'running',
        startedAt: START + index,
      }),
    );
    const view = presentNodeTree({ nodes });

    expect(presentedViewProblems(view)).toEqual([]);
    const drawn = componentsOf({ root: view.root, type: 'section' }).filter(
      ({ title }) => typeof title === 'string' && title.includes('(agent, running)'),
    );

    expect(drawn).toHaveLength(40);
    expect(presentedText(view)).toContain('50 more nodes are not shown');
  });

  it('draws a chain deeper than the view nests to its depth and counts the rest', () => {
    const chain = Array.from({ length: 12 }, (_, index) =>
      treeNode({
        id: `c${String(index)}`,
        ...(index > 0 && { parent: `c${String(index - 1)}` }),
        kind: 'agent',
        title: `Level ${String(index)}`,
        state: 'running',
        startedAt: START + index,
      }),
    );
    const view = presentNodeTree({ nodes: chain });

    expect(presentedViewProblems(view)).toEqual([]);
    const drawn = componentsOf({ root: view.root, type: 'section' }).filter(
      ({ title }) => typeof title === 'string' && title.startsWith('Level'),
    );

    expect(drawn).toHaveLength(5);
    expect(presentedText(view)).toContain('7 more nodes are not shown');
  });

  it('ends on a tree that is a circle, drawing nothing of it', () => {
    const circle = [
      treeNode({
        id: 'a',
        parent: 'b',
        kind: 'agent',
        title: 'A',
        state: 'running',
        startedAt: START,
      }),
      treeNode({
        id: 'b',
        parent: 'a',
        kind: 'agent',
        title: 'B',
        state: 'running',
        startedAt: START,
      }),
    ];
    const view = presentNodeTree({ nodes: circle });

    expect(presentedViewProblems(view)).toEqual([]);
    expect(presentedText(view)).toContain('2 more nodes are not shown');
  });

  it('treats a node whose parent is not in the tree as a root', () => {
    const orphan = treeNode({
      id: 'o',
      parent: 'gone',
      kind: 'agent',
      title: 'Orphan',
      state: 'running',
      startedAt: START,
    });

    expect(presentedText(presentNodeTree({ nodes: [orphan] }))).toContain('Orphan');
  });
});
