import { describe, expect, it } from 'vitest';
import { MAX_TREE_NODES } from '@sheavly/protocol/node/node.constants';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { until } from '@sheavly/testing/wait/until.fake';
import { NodeError } from '../../errors/nodes.errors.js';
import { NodeCommands } from '../../nodes/node-commands.service.js';
import { conversation } from '../../testing/stored-conversation.fake.js';
import type { TaskId } from '@sheavly/protocol/task/task.types';
import type { TaskRegistry } from '../tasks.service.js';
import type { StartTask } from '../tasks.types.js';

const CALL = callIdSchema.parse('call_1');

/** A run that goes on until it is aborted, as a cancelled piece of work does. */
const UNTIL_ABORTED: StartTask['run'] = async ({ signal }) => {
  await new Promise<void>((stop) => signal.addEventListener('abort', () => stop(), { once: true }));

  return { exitCode: null };
};

/** The node `id` is, as the node registry has it now. */
function nodeOfTask(tasks: TaskRegistry, id: TaskId) {
  const nodeId = tasks.nodeIdOf(id);

  return nodeId === undefined ? undefined : tasks.nodes.get(nodeId);
}

/** A conversation and the work of its main agent as a node of the kind `notes.sync`. */
function world() {
  const base = conversation();
  const { tasks, main, sessions } = base;
  const start = (more: Partial<StartTask> = {}) =>
    tasks.start({
      command: 'notes.sync',
      description: 'Syncs the notes',
      callId: CALL,
      sessionId: main.id,
      nodeKind: 'notes.sync',
      run: UNTIL_ABORTED,
      ...more,
    });

  return { ...base, start, commands: new NodeCommands({ sessions, tasks }) };
}

describe('a task that is a node of a kind an extension contributed', () => {
  it('opens a node of that kind under its session, with the work’s description as its title', async () => {
    const { tasks, start, nodeOf, main } = world();
    const task = start();

    expect(nodeOfTask(tasks, task.id)).toMatchObject({
      kind: 'notes.sync',
      title: 'Syncs the notes',
      state: 'running',
      parent: nodeOf(main.id),
      spawnedBy: CALL,
    });
    await tasks.cancelAll();
  });

  it('ends in the state its task settled in, as every other kind does', async () => {
    const { tasks, start } = world();
    const done = start({ run: async () => ({ exitCode: 0 }) });
    const failed = start({ run: async () => ({ exitCode: 2 }) });
    const cancelled = start();

    await tasks.cancel(cancelled.id);
    await until(() => tasks.runningCount === 0);

    const stateOf = (id: TaskId) => nodeOfTask(tasks, id)?.state;

    expect([stateOf(done.id), stateOf(failed.id), stateOf(cancelled.id)]).toEqual([
      'completed',
      'failed',
      'cancelled',
    ]);
  });

  it('never takes the agent node of the session it names, whatever its work kind', async () => {
    const { tasks, start, sessions, main } = world();
    const child = sessions.startChild({ parentId: main.id, startedByCall: CALL, title: 'sub' });
    const task = start({ backgroundKind: 'agent', agentSessionId: child.id });

    expect(nodeOfTask(tasks, task.id)?.kind).toBe('notes.sync');
    expect(tasks.nodeIdOf(task.id)).not.toBe(sessions.nodeIdOf(child.id));
    await tasks.cancelAll();
  });

  it('is cancelled by a command to its node, through the task that runs it', async () => {
    const { tasks, start, commands } = world();
    const task = start();
    const nodeId = tasks.nodeIdOf(task.id);

    if (!nodeId) throw new Error('the work has no node');

    expect(commands.target(nodeId)).toEqual({ kind: 'work', taskId: task.id });
    await commands.cancel({ nodeId, target: commands.target(nodeId) });
    expect(tasks.get(task.id)?.status).toBe('cancelled');
    expect(tasks.nodes.get(nodeId)?.state).toBe('cancelled');
  });

  it('counts against the nodes a conversation holds, and is refused past them with a typed error', () => {
    const { tasks, start } = world();

    while (tasks.nodes.list().length < MAX_TREE_NODES) {
      tasks.nodes.open({ kind: 'command', title: 'filler' });
    }

    expect(() => start()).toThrow(NodeError);
    expect(() => start()).toThrow(expect.objectContaining({ reason: 'too_many_nodes' }));
  });

  it.each(['agent', 'command', 'service', '', 'a', '.x', 'x.'])(
    'refuses the node kind %j with a typed error and leaves no node and no task',
    (nodeKind) => {
      const { tasks, start } = world();
      const nodes = tasks.nodes.list().length;

      expect(() => start({ nodeKind })).toThrow(NodeError);
      expect(() => start({ nodeKind })).toThrow(
        expect.objectContaining({ reason: 'invalid_node_kind' }),
      );
      expect(tasks.nodes.list()).toHaveLength(nodes);
      expect(tasks.list()).toEqual([]);
    },
  );

  it('does not repeat a long refused kind whole, and takes no task id', async () => {
    const { tasks, start } = world();

    let message = '';

    try {
      start({ nodeKind: 'x'.repeat(5000) });
    } catch (caughtError) {
      if (caughtError instanceof NodeError) message = caughtError.message;
    }

    expect(message).not.toBe('');
    expect(message.length).toBeLessThan(200);
    expect(start().id).toBe('t1');
    await tasks.cancelAll();
  });

  it('accepts lint.check', async () => {
    const { tasks, start } = world();
    const task = start({ nodeKind: 'lint.check' });

    expect(nodeOfTask(tasks, task.id)?.kind).toBe('lint.check');
    await tasks.cancelAll();
  });

  it('leaves the built-in kinds as they were: no node kind, the work kind decides', async () => {
    const { tasks, start } = world();
    const kinds = [
      start({ nodeKind: undefined }),
      start({ nodeKind: undefined, backgroundKind: 'service' }),
    ].map((task) => nodeOfTask(tasks, task.id)?.kind);

    expect(kinds).toEqual(['command', 'service']);
    await tasks.cancelAll();
  });
});
