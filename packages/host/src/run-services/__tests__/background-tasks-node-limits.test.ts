import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { StartableNodeKind } from '@sheavly/extension/extension/extension.types';
import { fakeExtension } from '@sheavly/extension/testing/extension.fake';
import { MAX_NODE_ENTRIES } from '@sheavly/protocol/node/node.constants';
import { NodeError } from '@sheavly/runtime/errors/nodes.errors';
import { NodeFieldInvalidError } from '../../errors/scopes.errors.js';
import { activated, thrownBy } from '../../testing/node-fields-run.fake.js';
import { scopeRun } from '../../testing/scope-run.fake.js';
import { waitingWork } from '../../testing/waiting-work.fake.js';
import { ScopeGuard } from '../scope-guard.service.js';
import { BackgroundTasksScope } from '../background-tasks.service.js';

const PAD = 'sk-secret-pad';

describe('what setNode refuses so that the tree can always carry the node', () => {
  it('refuses data that fits the extension’s own cap but not an entry of the tree, and keeps the old value', async () => {
    const { scope, node, registryNode, run } = await activated();
    const data = { done: 1, pad: PAD.repeat(1_250) };

    const refused = thrownBy(() => scope('notes').setNode({ node, data }));

    expect(refused).toBeInstanceOf(NodeFieldInvalidError);
    expect(refused).toMatchObject({ extension: 'notes', field: 'data' });
    expect(String(refused)).not.toContain(PAD);
    expect(registryNode(node)?.body?.data).toEqual({});
    await run.harness.tasks.cancelAll();
  });

  it('refuses a data and a text that fit apart and not together, naming data, and sets neither', async () => {
    const { scope, node, registryNode, run } = await activated();
    const data = { done: 1, pad: 'x'.repeat(14_500) };

    scope('notes').setNode({ node, data });

    const refused = thrownBy(() =>
      scope('notes').setNode({
        node,
        text: 'y'.repeat(2_000),
        data: { done: 2, pad: 'x'.repeat(15_000) },
      }),
    );
    const textOnly = thrownBy(() => scope('notes').setNode({ node, text: 'y'.repeat(2_000) }));

    expect(refused).toBeInstanceOf(NodeFieldInvalidError);
    expect(refused).toMatchObject({ field: 'data' });
    expect(textOnly).toBeInstanceOf(NodeFieldInvalidError);
    expect(textOnly).toMatchObject({ field: 'text' });
    expect(registryNode(node)?.body).toMatchObject({ data });
    expect(registryNode(node)?.body?.text).toBeUndefined();
    await run.harness.tasks.cancelAll();
  });

  it('never puts null for data on the tree, whatever alternation of data and text is tried', async () => {
    const { scope, node, run } = await activated();

    for (let index = 0; index < 20; index++) {
      thrownBy(() =>
        scope('notes').setNode({
          node,
          data: { done: index, pad: 'x'.repeat(15_000 + index) },
          text: 'y'.repeat(2_000),
        }),
      );
      scope('notes').setNode({ node, data: { done: index, pad: 'x'.repeat(5_000) } });
    }

    const nulls = run.harness.nodes.tree.read(0).filter((entry) => entry.node.body?.data === null);

    expect(nulls).toEqual([]);
    await run.harness.tasks.cancelAll();
  });

  it('takes a data that fits', async () => {
    const { scope, node, registryNode, run } = await activated();

    scope('notes').setNode({ node, data: { done: 1, pad: 'x'.repeat(10_000) } });

    expect(registryNode(node)?.body?.data).toMatchObject({ done: 1 });
    await run.harness.tasks.cancelAll();
  });
});

describe('what setNode counts against the node’s quota', () => {
  it('refuses the change after the node’s count, sets nothing of it, and lets a call that changes nothing through', async () => {
    const { scope, node, registryNode, run } = await activated();
    const tree = run.harness.nodes.tree.next;

    for (let index = 0; index < MAX_NODE_ENTRIES; index++) {
      scope('notes').setNode({ node, text: index % 2 === 0 ? 'a' : 'b' });
    }

    const refused = thrownBy(() => scope('notes').setNode({ node, title: 'Renamed', text: 'c' }));
    const treeAfter = run.harness.nodes.tree.next;

    expect(refused).toBeInstanceOf(NodeError);
    expect(refused).toMatchObject({ reason: 'entry_quota' });
    expect(registryNode(node)).toMatchObject({ title: 'waits', body: { text: 'b' } });
    expect(treeAfter).toBe(tree + MAX_NODE_ENTRIES);
    expect(() => scope('notes').setNode({ node, text: 'b' })).not.toThrow();
    expect(run.harness.nodes.tree.next).toBe(treeAfter);
    await run.harness.tasks.cancelAll();
  });
});

describe('setNode for a node whose kind is no longer contributed', () => {
  /** A scope for `notes` whose recorded kinds `forget` empties, over a real harness. */
  function driftingScope() {
    const { harness } = scopeRun();
    const kinds: StartableNodeKind[] = [
      {
        name: 'notes.sync',
        version: 1,
        schema: z.object({}),
        cursor: 'sequence',
        completion: 'finite',
      },
    ];
    const extension = fakeExtension({ name: 'notes', grants: ['task:start'] });
    const guard = new ScopeGuard({
      extension: {
        name: 'notes',
        manifest: extension.manifest,
        contributedTools: () => [],
        contributedNodeKinds: () => [...kinds],
      },
      service: 'background-tasks',
    });
    const scope = new BackgroundTasksScope({
      guard,
      registry: harness.tasks,
      sessions: harness.sessions,
    });
    const task = scope.start({ ...waitingWork(harness.mainSession.id), nodeKind: 'notes.sync' });
    const node = harness.tasks.nodeIdOf(task.id);

    if (node === undefined) throw new Error('the task has no node');

    return { harness, scope, node, forget: () => kinds.splice(0) };
  }

  it('throws instead of dropping data and text, applying nothing', async () => {
    const { harness, scope, node, forget } = driftingScope();

    forget();

    for (const fields of [{ data: { a: 1 } }, { text: 'hi' }, { title: 'New', data: { a: 1 } }]) {
      const refused = thrownBy(() => scope.setNode({ node, ...fields }));

      expect(refused).toBeInstanceOf(NodeFieldInvalidError);
      expect(refused).toMatchObject({ extension: 'notes' });
    }

    expect(harness.nodes.get(node)).toMatchObject({ title: 'waits', body: { data: {} } });
    expect(harness.nodes.get(node)?.body?.text).toBeUndefined();
    await harness.tasks.cancelAll();
  });

  it('still takes a title and a status, which need no record of the kind', async () => {
    const { harness, scope, node, forget } = driftingScope();

    forget();
    scope.setNode({ node, title: 'Renamed', status: 'ok' });

    expect(harness.nodes.get(node)).toMatchObject({ title: 'Renamed', status: 'ok' });
    await harness.tasks.cancelAll();
  });
});
