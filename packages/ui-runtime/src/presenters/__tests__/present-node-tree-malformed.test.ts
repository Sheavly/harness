/**
 * What this enforces: a tree that is not what it claims to be is a view that says it could not be
 * shown, never an exception; and the time of presenting a tree grows with its size, not with its
 * square. "Linear" is a ratio, as in the markdown rule's tests: a tree of 100,000 siblings is timed
 * against one of 10,000 in the same run, so a slow machine slows both. A quadratic presenter takes
 * about 100 times as long (45 seconds for 100,000 nodes); a linear one about 10.
 */
import { describe, expect, it } from 'vitest';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { malformed } from '../../testing/malformed-values.fake.js';
import { presentedText, presentedViewProblems } from '../../testing/presented-view.fake.js';
import { storedTree } from '../../testing/presenter-tree.fake.js';
import { presentNodeTree } from '../present-node-tree.utils.js';

/** `count` agents that are all roots, made by copying one parsed node (parsing 100,000 would time the schema). */
function siblings(count: number) {
  const [first] = storedTree().nodes;

  if (first === undefined) throw new TypeError('the stored tree has a node');

  return Array.from({ length: count }, (_, index) => ({
    ...first,
    id: nodeIdSchema.parse(`n${String(index)}`),
  }));
}

/** The milliseconds `run` takes. */
function took(run: () => unknown): number {
  const started = performance.now();

  run();

  return performance.now() - started;
}

describe('presentNodeTree never throws', () => {
  it.each([
    ['nodes that are undefined', { nodes: undefined }],
    ['nodes that are a string', { nodes: 'main' }],
    ['a node that is null', { nodes: [null] }],
    ['a node with no title', { nodes: [{ id: 'x', kind: 'agent', state: 'running' }] }],
    ['a node with no id', { nodes: [{ kind: 'agent', title: 'x', state: 'running' }] }],
  ])('answers the unshown view for %s', (_name, fields) => {
    const view = presentNodeTree(malformed(storedTree(), fields));

    expect(view).toMatchObject({ key: 'node-tree', surface: 'panel', title: 'Tasks' });
    expect(presentedText(view)).toContain('could not be shown');
    expect(presentedViewProblems(view)).toEqual([]);
  });

  it('answers for a tree that is not an object', () => {
    for (const tree of [undefined, null, 7]) {
      expect(presentedText(presentNodeTree(tree as never))).toContain('could not be shown');
    }
  });

  it('holds a node whose own title throws as a view that says it could not be shown', () => {
    const [first] = storedTree().nodes;
    const throwing = Object.defineProperty({ ...first }, 'title', {
      enumerable: true,
      get() {
        throw new TypeError('no title');
      },
    });

    expect(presentedText(presentNodeTree({ nodes: [throwing as never] }))).toContain(
      'could not be shown',
    );
  });
});

describe('presentNodeTree takes time in proportion to the tree', () => {
  it('draws 100,000 siblings in about ten times the time of 10,000, and says how many are left', () => {
    const small = siblings(10_000);
    const large = siblings(100_000);

    // Warm the code before anything is timed, as the markdown tests do.
    presentNodeTree({ nodes: small });

    const reference = Math.max(
      took(() => presentNodeTree({ nodes: small })),
      1,
    );
    const view = presentNodeTree({ nodes: large });
    const time = took(() => presentNodeTree({ nodes: large }));
    const after = Math.max(
      took(() => presentNodeTree({ nodes: small })),
      1,
    );
    const allowed = Math.max(40 * Math.max(reference, after), 2_000);

    expect(presentedText(view)).toContain('99960 more nodes are not shown');
    expect(presentedViewProblems(view)).toEqual([]);
    expect(time).toBeLessThan(allowed);
  });

  it('draws a chain of 100,000 nodes, each the child of the one before, to the depth it holds', () => {
    const [first] = storedTree().nodes;
    const chain = Array.from({ length: 100_000 }, (_, index) => ({
      ...first,
      id: nodeIdSchema.parse(`c${String(index)}`),
      ...(index > 0 && { parent: nodeIdSchema.parse(`c${String(index - 1)}`) }),
    }));
    const view = presentNodeTree({ nodes: chain as never });

    expect(presentedViewProblems(view)).toEqual([]);
    expect(presentedText(view)).toContain('99995 more nodes are not shown');
  });
});
