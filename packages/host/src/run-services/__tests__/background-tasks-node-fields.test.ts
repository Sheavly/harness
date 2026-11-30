import { describe, expect, it } from 'vitest';
import { ExtensionEmitError } from '@sheavly/extension/errors/emit.errors';
import { ExtensionUndeclaredError } from '@sheavly/extension/errors/manifest.errors';
import { RUN_SERVICE_GRANTS } from '@sheavly/extension/run-services/run-service-grants.constants';
import { BACKGROUND_TASKS } from '@sheavly/extension/run-services/run-services.utils';
import { MAX_EXTENSION_DATA_BYTES } from '@sheavly/protocol/extension/extension.constants';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { NodeError } from '@sheavly/runtime/errors/nodes.errors';
import { ScopeDeactivatedError } from '@sheavly/extension/errors/scopes.errors';
import { NodeFieldInvalidError } from '../../errors/scopes.errors.js';
import {
  activated,
  KINDS_OF,
  setNodeUntyped,
  thrownBy,
} from '../../testing/node-fields-run.fake.js';
import { scopeRun } from '../../testing/scope-run.fake.js';
import { waitingWork } from '../../testing/waiting-work.fake.js';

describe('the node of a task an extension started', () => {
  it('is named by nodeOf for its owner, and an owner’s only', async () => {
    const { scope, task, theirs, node } = await activated();

    expect(node).toBeDefined();
    expect(scope('other').nodeOf(task.id)).toBeUndefined();
    expect(scope('notes').nodeOf(theirs.id)).toBeUndefined();
  });

  it('starts with the version and cursor the host recorded, whatever the caller passes', async () => {
    const { scope, run, main, registryNode } = await activated();
    const forged = Object.assign(waitingWork(main), {
      nodeKind: 'notes.sync',
      nodeShape: { version: 99, cursor: 'sequence' },
    });
    const id = scope('notes').nodeOf(scope('notes').start(forged).id);

    expect(registryNode(id)?.body).toMatchObject({ version: 5, cursor: 'byte' });
    await run.harness.tasks.cancelAll();
  });

  it('takes its title, status, data and text from its owner, as given', async () => {
    const { scope, node, registryNode, run } = await activated();

    scope('notes').setNode({
      node,
      title: 'Syncing notes',
      status: 'half way',
      data: { done: 5 },
      text: 'Half done',
    });

    expect(registryNode(node)).toMatchObject({
      title: 'Syncing notes',
      status: 'half way',
      body: { version: 5, data: { done: 5 }, text: 'Half done' },
    });
    await run.harness.tasks.cancelAll();
  });

  it('leaves a field it is not given as it was', async () => {
    const { scope, node, registryNode, run } = await activated();

    scope('notes').setNode({ node, status: 'one' });
    scope('notes').setNode({ node, title: 'Two' });

    expect(registryNode(node)).toMatchObject({ title: 'Two', status: 'one' });
    await run.harness.tasks.cancelAll();
  });

  // The title and status are single line plain text: what the terminal escapes is refused here.
  it.each([
    ['a newline', 'one\ntwo'],
    ['an escape sequence', '\u001b[31mred'],
    ['a tab', 'a\tb'],
    ['a zero-width joiner', 'a\u200db'],
    ['a line separator', 'a\u2028b'],
    ['only blanks', '   '],
    ['an empty string', ''],
    ['more than 200 characters', 'x'.repeat(201)],
    ['a number', 42],
    ['an object', { toString: () => 'x' }],
  ])('refuses a title and a status with %s, and keeps the old values', async (_label, value) => {
    const { scope, node, registryNode, run } = await activated();

    scope('notes').setNode({ node, title: 'Old title', status: 'old status' });

    for (const field of ['title', 'status'] as const) {
      const refused = thrownBy(() => setNodeUntyped(scope('notes'), { node, [field]: value }));

      expect(refused).toBeInstanceOf(NodeFieldInvalidError);
      expect(refused).toMatchObject({ extension: 'notes', field });
    }

    expect(registryNode(node)).toMatchObject({ title: 'Old title', status: 'old status' });
    await run.harness.tasks.cancelAll();
  });

  it('never prints a refused title', async () => {
    const { scope, node, run } = await activated();
    const refused = thrownBy(() =>
      scope('notes').setNode({ node, title: 'sk-secret-token\nsecond line' }),
    );

    expect(refused).toBeInstanceOf(NodeFieldInvalidError);
    expect(String(refused)).not.toContain('sk-secret-token');
    await run.harness.tasks.cancelAll();
  });

  it('checks every field before it sets any: one refusal leaves the node as it was', async () => {
    const { scope, node, registryNode, run } = await activated();

    const refused = thrownBy(() =>
      scope('notes').setNode({ node, title: 'New title', status: 'new', data: { done: 'no' } }),
    );

    expect(refused).toBeInstanceOf(ExtensionEmitError);
    expect(registryNode(node)).toMatchObject({ title: 'waits', body: { data: {} } });
    expect(registryNode(node)?.status).toBeUndefined();
    await run.harness.tasks.cancelAll();
  });

  it('refuses data that fails the kind’s schema, naming the path and not the value', async () => {
    const { scope, node, run } = await activated();
    const refused = thrownBy(() =>
      scope('notes').setNode({ node, data: { done: 'sk-secret-value' } }),
    );

    expect(refused).toBeInstanceOf(ExtensionEmitError);
    expect(String(refused)).toContain('done');
    expect(String(refused)).not.toContain('sk-secret-value');
    await run.harness.tasks.cancelAll();
  });

  it('refuses text that is empty or too long and data over the byte cap', async () => {
    const { scope, node, run } = await activated();
    const set = (fields: object) => () => scope('notes').setNode({ node, ...fields });

    expect(set({ text: '' })).toThrow(ExtensionEmitError);
    expect(set({ text: 'x'.repeat(2001) })).toThrow(ExtensionEmitError);
    expect(set({ data: { done: 1, pad: 'x'.repeat(MAX_EXTENSION_DATA_BYTES) } })).toThrow(
      ExtensionEmitError,
    );
    await run.harness.tasks.cancelAll();
  });

  it('refuses hostile data with a typed error that prints none of it', async () => {
    const { scope, node, run } = await activated();
    const cycle: { self?: unknown; done: number } = { done: 1 };

    cycle.self = cycle;

    for (const data of [
      cycle,
      { done: 10n },
      {
        get done(): number {
          throw new Error('sk-getter');
        },
      },
    ]) {
      const refused = thrownBy(() => scope('notes').setNode({ node, data }));

      expect(refused).toBeInstanceOf(ExtensionEmitError);
      expect(String(refused)).not.toContain('sk-getter');
    }

    await run.harness.tasks.cancelAll();
  });

  it('reads each field of the call once, so a getter that answers differently decides nothing', async () => {
    const { scope, node, registryNode, run } = await activated();
    const reads: string[] = [];

    scope('notes').setNode({
      get node() {
        reads.push('node');

        return reads.length > 1 ? nodeIdSchema.parse('other-node') : node;
      },
      get title() {
        reads.push('title');

        return 'Read once';
      },
      get status() {
        reads.push('status');

        return undefined;
      },
      get data() {
        reads.push('data');

        return { done: 2 };
      },
      get text() {
        reads.push('text');

        return 'Text';
      },
    });

    expect(reads).toEqual(['node', 'title', 'status', 'data', 'text']);
    expect(registryNode(node)).toMatchObject({ title: 'Read once', body: { data: { done: 2 } } });
    await run.harness.tasks.cancelAll();
  });
});

describe('refusing to set a node that is not the extension’s own', () => {
  it('reads another extension’s node, an unknown id and a built-in node as one and the same unknown', async () => {
    const { scope, run, theirs, main } = await activated();
    const other = scope('other').nodeOf(theirs.id);
    const agent = run.harness.sessions.nodeIdOf(main);
    const missing = nodeIdSchema.parse('no-such-node');
    const refusals = [other, agent, missing].map((node) =>
      thrownBy(() => scope('notes').setNode({ node: node ?? missing, title: 'Hijacked' })),
    );

    for (const refused of refusals) {
      expect(refused).toBeInstanceOf(NodeError);
      expect(refused).toMatchObject({ reason: 'unknown_node' });
    }

    expect(new Set(refusals.map(String)).size).toBe(1);
    expect(other && run.harness.nodes.get(other)?.title).toBe('waits');
    await run.harness.tasks.cancelAll();
  });

  it('refuses a value that is not a node id, without printing it', async () => {
    const { scope, run } = await activated();
    const hostile = {
      toString: () => {
        throw new Error('no');
      },
    };

    for (const node of ['Not A Node', 42, null, hostile, 10n, Symbol('s')]) {
      const refused = thrownBy(() => setNodeUntyped(scope('notes'), { node, title: 'x' }));

      expect(refused).toBeInstanceOf(NodeError);
      expect(String(refused)).not.toContain('Not A Node');
    }

    await run.harness.tasks.cancelAll();
  });

  it('refuses fields for the node of its own command, which is no extension kind', async () => {
    const { scope, run, main } = await activated();
    const command = scope('notes').start(waitingWork(main));
    const node = scope('notes').nodeOf(command.id);

    expect(node).toBeDefined();
    expect(
      thrownBy(() => scope('notes').setNode({ node: node ?? nodeIdSchema.parse('x'), title: 'x' })),
    ).toMatchObject({ reason: 'not_an_extension_node' });
    await run.harness.tasks.cancelAll();
  });

  it('refuses fields for a node that ended, and keeps what it had', async () => {
    const { scope, run, node, task, registryNode } = await activated();

    scope('notes').setNode({ node, status: 'working' });
    await scope('notes').cancel(task.id);

    expect(thrownBy(() => scope('notes').setNode({ node, status: 'late' }))).toMatchObject({
      reason: 'node_closed',
    });
    expect(registryNode(node)?.status).toBe('working');
    await run.harness.tasks.cancelAll();
  });
});

describe('what task:read reads of a node', () => {
  it('is its owner’s own tasks: another extension holding only task:read reads none of them', async () => {
    const run = scopeRun();
    const requires = [BACKGROUND_TASKS.name];

    await run.activate([
      { name: 'owner', requires, grants: ['task:start', 'task:read'], kinds: KINDS_OF('owner') },
      { name: 'reader', requires, grants: ['task:read'] },
    ]);

    const owner = run.servicesOf('owner').get(BACKGROUND_TASKS);
    const reader = run.servicesOf('reader').get(BACKGROUND_TASKS);
    const main = run.harness.mainSession.id;
    const node = owner.start({ ...waitingWork(main), nodeKind: 'owner.sync' });
    const command = owner.start(waitingWork(main));

    for (const task of [node, command]) {
      expect(reader.get(task.id)).toBeUndefined();
      expect(reader.report(task.id)).toBeUndefined();
      expect(reader.nodeOf(task.id)).toBeUndefined();
    }

    expect(reader.list()).toEqual([]);
    // What the owner reads of its own node is the task: the node's data and entries are not on it.
    expect(Object.keys(owner.get(node.id) ?? {})).not.toEqual(
      expect.arrayContaining(['data', 'entries', 'body']),
    );
    await run.harness.tasks.cancelAll();
  });

  it('has no member that reads a command’s output: that is output:read’s, in its own service', () => {
    const grants: string[] = Object.values(RUN_SERVICE_GRANTS['background-tasks']);

    expect(grants).not.toContain('output:read');
  });
});

describe('the grants and the life of setNode', () => {
  it('needs task:start for setNode and task:read for nodeOf', async () => {
    const run = scopeRun();
    const requires = [BACKGROUND_TASKS.name];

    await run.activate([
      { name: 'starter', requires, grants: ['task:start'], kinds: KINDS_OF('starter') },
      { name: 'reader', requires, grants: ['task:read'] },
    ]);

    const starter = run.servicesOf('starter').get(BACKGROUND_TASKS);
    const reader = run.servicesOf('reader').get(BACKGROUND_TASKS);
    const task = starter.start({
      ...waitingWork(run.harness.mainSession.id),
      nodeKind: 'starter.sync',
    });
    const node = run.harness.tasks.nodeIdOf(task.id) ?? nodeIdSchema.parse('x');

    expect(() => starter.nodeOf(task.id)).toThrow(ExtensionUndeclaredError);
    expect(() => starter.setNode({ node, title: 'Ok' })).not.toThrow();
    expect(() => reader.setNode({ node, title: 'No' })).toThrow(ExtensionUndeclaredError);
    expect(run.harness.nodes.get(node)?.title).toBe('Ok');
    await run.harness.tasks.cancelAll();
  });

  it('is refused once the extension stops, and the node keeps running', async () => {
    const { scope, run, node, task, deactivate, registryNode } = await activated();
    const tasks = scope('notes');

    await deactivate();

    expect(() => tasks.setNode({ node, title: 'Late' })).toThrow(ScopeDeactivatedError);
    expect(() => tasks.nodeOf(task.id)).toThrow(ScopeDeactivatedError);
    expect(registryNode(node)).toMatchObject({ state: 'running', title: 'waits' });
    await run.harness.tasks.cancelAll();
  });
});
