import { afterEach, describe, expect, it } from 'vitest';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import type { SessionRef } from '@sheavly/protocol/session/session.types';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { TaskError } from '../../errors/tasks.errors.js';
import { SessionRegistry } from '../../sessions/sessions.service.js';
import { TASK_INTERRUPT_REASON } from '../../tasks/tasks.constants.js';
import { TaskRegistry } from '../../tasks/tasks.service.js';
import { NodeWorkControl } from '../node-work-control.service.js';

let tasks: TaskRegistry;

afterEach(async () => {
  await tasks.cancelAll();
});

/** A main session and a child, a `NodeWorkControl` over the real registry both share. */
function world() {
  const sessions = new SessionRegistry();

  tasks = new TaskRegistry(sessions.nodeOwners);

  const main = sessions.startMain({ title: 'Main' });
  const child = sessions.startChild({
    title: 'Child',
    startedByCall: callIdSchema.parse('child-call'),
    parentId: main.id,
  });
  const reasons: unknown[] = [];

  /** Work of `owner` that runs until it is stopped, noting why. */
  const start = (owner: SessionRef, backgroundKind: 'task' | 'service' = 'task') => {
    const task = tasks.start({
      command: 'sleep',
      description: 'sleeps',
      sessionId: owner.id,
      backgroundKind,
      run: ({ signal }) =>
        new Promise((resolve) =>
          signal.addEventListener('abort', () => {
            reasons.push(signal.reason);
            resolve({ exitCode: 1 });
          }),
        ),
    });
    const node = tasks.nodeIdOf(task.id);

    if (node === undefined) throw new Error('the task has a node');

    return { task, node };
  };
  const nodeOf = (session: SessionRef): NodeId => {
    const node = sessions.nodeIdOf(session.id);

    if (node === undefined) throw new Error('the session has a node');

    return node;
  };

  return { sessions, main, child, reasons, start, nodeOf, control: new NodeWorkControl({ tasks }) };
}

describe('NodeWorkControl cancel and interrupt act only for the owner', () => {
  it('cancels the work of the session that started it', async () => {
    const w = world();
    const { task, node } = w.start(w.main);

    await expect(w.control.cancel({ sessionId: w.main.id, id: node })).resolves.toMatchObject({
      status: 'cancelled',
    });
    expect(tasks.get(task.id)?.status).toBe('cancelled');
  });

  it('interrupts with the interrupt reason and releases the task', async () => {
    const w = world();
    const { task, node } = w.start(w.main);

    await expect(w.control.interrupt({ sessionId: w.main.id, id: node })).resolves.toMatchObject({
      status: 'cancelled',
    });
    expect(w.reasons).toEqual([TASK_INTERRUPT_REASON]);
    expect(tasks.get(task.id)).toBeUndefined();
  });

  it('answers a session that is not the owner with nothing, and the task keeps running', async () => {
    const w = world();
    const { task, node } = w.start(w.child);

    await expect(w.control.cancel({ sessionId: w.main.id, id: node })).resolves.toBeUndefined();
    await expect(w.control.interrupt({ sessionId: w.main.id, id: node })).resolves.toBeUndefined();
    expect(tasks.get(task.id)?.status).toBe('running');
  });

  it('reads a node whose task was released as unknown', async () => {
    const w = world();
    const { task, node } = w.start(w.main);

    await tasks.cancel(task.id);
    tasks.release(task.id);

    await expect(w.control.cancel({ sessionId: w.main.id, id: node })).resolves.toBeUndefined();
    await expect(w.control.interrupt({ sessionId: w.main.id, id: node })).resolves.toBeUndefined();
  });

  it('reads a node with no task, a main session or an idle agent, as unknown', async () => {
    const w = world();

    for (const session of [w.main, w.child]) {
      const id = w.nodeOf(session);

      await expect(w.control.cancel({ sessionId: w.main.id, id })).resolves.toBeUndefined();
      await expect(w.control.interrupt({ sessionId: w.main.id, id })).resolves.toBeUndefined();
    }
  });

  it('reads a live task id given as a node id as unknown, and the task keeps running', async () => {
    const w = world();
    const { task } = w.start(w.main);
    const asNode = nodeIdSchema.parse(task.id);

    await expect(w.control.cancel({ sessionId: w.main.id, id: asNode })).resolves.toBeUndefined();
    await expect(
      w.control.interrupt({ sessionId: w.main.id, id: asNode }),
    ).resolves.toBeUndefined();
    expect(tasks.get(task.id)?.status).toBe('running');
  });
});

describe('NodeWorkControl and work with no owner', () => {
  it('is open to every session, as the registry reads it; a later change must be deliberate', async () => {
    const w = world();
    const ownerless = tasks.start({
      command: 'sleep',
      description: 'sleeps',
      run: ({ signal }) =>
        new Promise((resolve) => signal.addEventListener('abort', () => resolve({ exitCode: 1 }))),
    });
    const node = tasks.nodeIdOf(ownerless.id);

    if (node === undefined) throw new Error('the task has a node');

    await expect(w.control.cancel({ sessionId: w.child.id, id: node })).resolves.toMatchObject({
      status: 'cancelled',
    });
  });
});

describe('NodeWorkControl group is atomic', () => {
  it('refuses the whole group when one node is not the caller’s, grouping nothing', () => {
    const w = world();
    const mine = w.start(w.main);
    const theirs = w.start(w.child);

    expect(() =>
      w.control.group({ sessionId: w.main.id, ids: [mine.node, theirs.node], reason: 'r' }),
    ).toThrow(TaskError);
    expect(tasks.get(mine.task.id)?.reason).toBeUndefined();
    expect(tasks.get(theirs.task.id)?.reason).toBeUndefined();
  });

  it('sets the reason on every member of a group that succeeds', () => {
    const w = world();
    const first = w.start(w.main);
    const second = w.start(w.main);

    w.control.group({ sessionId: w.main.id, ids: [first.node, second.node], reason: 'together' });

    expect(tasks.get(first.task.id)?.reason).toBe('together');
    expect(tasks.get(second.task.id)?.reason).toBe('together');
  });
});
