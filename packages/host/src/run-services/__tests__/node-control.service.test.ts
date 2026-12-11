import { describe, expect, it } from 'vitest';
import { ExtensionUndeclaredError } from '@sheavly/extension/errors/manifest.errors';
import { ScopeDeactivatedError } from '@sheavly/extension/errors/scopes.errors';
import { NODE_CONTROL } from '@sheavly/extension/run-services/run-services.utils';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { TaskError } from '@sheavly/runtime/errors/tasks.errors';
import { TASK_INTERRUPT_REASON } from '@sheavly/runtime/tasks/tasks.constants';
import { finiteWork, serviceWork, startWork } from '@sheavly/runtime/tasks/work.utils';
import { scopeRun } from '../../testing/scope-run.fake.js';
import { waitingWork as waiting } from '../../testing/waiting-work.fake.js';

const controller = (grants: string[]) => ({
  name: 'c',
  requires: [NODE_CONTROL.name],
  grants,
});
const GRANTED = ['node:control'];
const unknownNode = nodeIdSchema.parse('zz99');

/** A run with a main session, a child, and one task of work on each, started by the registry itself. */
async function runWithWork(grants = GRANTED) {
  const run = scopeRun();
  const main = run.harness.mainSession.id;
  const child = run.harness.sessions.startChild({
    parentId: main,
    startedByCall: callIdSchema.parse('c1'),
    title: 'child',
  });

  await run.activate([controller(grants)]);

  const registry = run.harness.tasks;
  const onMain = startWork({ tasks: registry, work: waiting(main) });
  const onChild = startWork({ tasks: registry, work: waiting(child.id) });
  const nodeOf = (task: { id: typeof onMain.id }) => {
    const node = registry.nodeIdOf(task.id);

    if (node === undefined) throw new Error('the task has a node');

    return node;
  };

  return {
    run,
    main,
    child,
    onMain,
    onChild,
    nodeOf,
    control: run.servicesOf('c').get(NODE_CONTROL),
  };
}

describe('the node-control service', () => {
  it('cancels the work of a node the session started, by node id', async () => {
    const { run, main, onMain, nodeOf, control } = await runWithWork();

    await expect(control.cancel({ sessionId: main, id: nodeOf(onMain) })).resolves.toMatchObject({
      status: 'cancelled',
    });
    expect(run.harness.tasks.get(onMain.id)?.status).toBe('cancelled');
  });

  it('treats the work of another session, a node with no work and an unknown node as unknown', async () => {
    const { run, main, onChild, nodeOf, control } = await runWithWork();

    // The child started its own work: the main session did not.
    await expect(control.cancel({ sessionId: main, id: nodeOf(onChild) })).resolves.toBeUndefined();
    await expect(control.cancel({ sessionId: main, id: unknownNode })).resolves.toBeUndefined();
    await expect(
      control.interrupt({ sessionId: main, id: nodeOf(onChild) }),
    ).resolves.toBeUndefined();
    expect(run.harness.tasks.get(onChild.id)?.status).toBe('running');
    await run.harness.tasks.cancelAll();
  });

  it('treats a node whose work was released as unknown', async () => {
    const { run, main, nodeOf, control } = await runWithWork();
    const done = startWork({
      tasks: run.harness.tasks,
      work: finiteWork({
        command: 'say',
        description: 'says',
        sessionId: main,
        run: async () => ({ exitCode: 0 }),
      }),
    });
    const node = nodeOf(done);

    await run.harness.tasks.nextSettled();
    run.harness.tasks.takeDeliveries();

    expect(run.harness.tasks.release(done.id)).toBe(true);
    await expect(control.cancel({ sessionId: main, id: node })).resolves.toBeUndefined();
    await run.harness.tasks.cancelAll();
  });

  it('interrupts with the interrupt reason, and leaves another session’s work alone', async () => {
    const { run, main, onChild, nodeOf, control } = await runWithWork();
    const seen = Promise.withResolvers<unknown>();
    const mine = startWork({
      tasks: run.harness.tasks,
      work: finiteWork({
        command: 'wait',
        description: 'waits',
        sessionId: main,
        run: ({ signal }) =>
          new Promise((resolve) => {
            signal.addEventListener('abort', () => {
              seen.resolve(signal.reason);
              resolve({ exitCode: 1 });
            });
          }),
      }),
    });

    await expect(
      control.interrupt({ sessionId: main, id: nodeOf(onChild) }),
    ).resolves.toBeUndefined();
    await expect(control.interrupt({ sessionId: main, id: nodeOf(mine) })).resolves.toMatchObject({
      status: 'cancelled',
    });
    expect(await seen.promise).toBe(TASK_INTERRUPT_REASON);
    await run.harness.tasks.cancelAll();
  });

  it('groups the work of nodes the session started, and holds their results', async () => {
    const { run, main, onMain, nodeOf, control } = await runWithWork();

    control.group({ sessionId: main, ids: [nodeOf(onMain)], reason: 'together' });

    expect(run.harness.tasks.get(onMain.id)?.reason).toBe('together');
    await run.harness.tasks.cancelAll();
  });

  it('refuses a group atomically for a node that is unknown, foreign or without work', async () => {
    const { run, main, onMain, onChild, nodeOf, control } = await runWithWork();

    for (const bad of [unknownNode, nodeOf(onChild)]) {
      expect(() =>
        control.group({ sessionId: main, ids: [nodeOf(onMain), bad], reason: 'r' }),
      ).toThrow(TaskError);
    }

    // Nothing was grouped by the refusals: the good one groups still.
    expect(run.harness.tasks.get(onMain.id)?.reason).toBeUndefined();
    control.group({ sessionId: main, ids: [nodeOf(onMain)], reason: 'r' });
    await run.harness.tasks.cancelAll();
  });

  it('words every group refusal by node, never naming a task id', async () => {
    const { run, main, child, onMain, nodeOf, control } = await runWithWork();
    const service = startWork({
      tasks: run.harness.tasks,
      work: serviceWork({
        command: 'serve',
        description: 'serves',
        sessionId: main,
        run: ({ signal }) =>
          new Promise((resolve) =>
            signal.addEventListener('abort', () => resolve({ exitCode: 1 })),
          ),
      }),
    });
    const grouped = startWork({ tasks: run.harness.tasks, work: waiting(main) });
    const noWork = (session: typeof main) => {
      const id = run.harness.sessions.nodeIdOf(session);

      if (id === undefined) throw new Error('the session has a node');

      return id;
    };

    control.group({ sessionId: main, ids: [nodeOf(grouped)], reason: 'first' });

    const refusals = {
      'a node with no work (main)': [noWork(main)],
      'a node with no work (idle agent)': [noWork(child.id)],
      'a duplicate node': [nodeOf(onMain), nodeOf(onMain)],
      'a service node': [nodeOf(service)],
      'an already grouped node': [nodeOf(grouped)],
    };

    for (const [name, ids] of Object.entries(refusals)) {
      const refusal = (() => {
        try {
          control.group({ sessionId: main, ids, reason: 'r' });
        } catch (caughtError) {
          return caughtError;
        }

        return undefined;
      })();

      expect(refusal, name).toBeInstanceOf(TaskError);
      expect((refusal as TaskError).message, name).not.toMatch(/\bt\d+\b/);
      // The refusal names the node the caller gave, so the model knows which one it was.
      expect((refusal as TaskError).message, name).toContain(String(ids.at(-1)));
    }

    expect(run.harness.tasks.get(onMain.id)?.reason).toBeUndefined();
    await run.harness.tasks.cancelAll();
  });

  it('refuses each verb without node:control, naming the extension and the grant', async () => {
    const { run, main, onMain, nodeOf, control } = await runWithWork([]);

    expect(() => control.group({ sessionId: main, ids: [nodeOf(onMain)], reason: 'r' })).toThrow(
      ExtensionUndeclaredError,
    );
    await expect(control.cancel({ sessionId: main, id: nodeOf(onMain) })).rejects.toThrow(
      /node:control/,
    );
    await expect(control.interrupt({ sessionId: main, id: nodeOf(onMain) })).rejects.toThrow(
      /node:control/,
    );
    expect(run.harness.tasks.get(onMain.id)?.status).toBe('running');
    await run.harness.tasks.cancelAll();
  });

  it('exposes no registry member and is frozen', async () => {
    const { control } = await runWithWork();

    for (const name of ['start', 'cancelAll', 'cancelSession', 'takeDeliveries', 'release']) {
      expect(name in control).toBe(false);
    }

    expect(Object.isFrozen(control)).toBe(true);
  });

  it('throws deactivated after the host stops the extension', async () => {
    const run = scopeRun();
    const { deactivate } = await run.activate([controller(GRANTED)]);
    const control = run.servicesOf('c').get(NODE_CONTROL);

    await deactivate();

    await expect(
      control.cancel({ sessionId: run.harness.mainSession.id, id: unknownNode }),
    ).rejects.toThrow(ScopeDeactivatedError);
  });
});
