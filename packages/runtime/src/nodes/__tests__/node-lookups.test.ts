import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import { describe, expect, it } from 'vitest';
import { SessionRegistry } from '../../sessions/sessions.service.js';
import { startControlledTask } from '../../testing/controlled-task.fake.js';
import { TaskRegistry } from '../../tasks/tasks.service.js';

const CALL = callIdSchema.parse('call_1');

function conversation() {
  const sessions = new SessionRegistry();
  const tasks = new TaskRegistry(sessions.nodeOwners);
  const main = sessions.startMain({ title: 'main', id: sessionIdSchema.parse('main') });

  return { sessions, tasks, main };
}

describe('the lookups between a node and its session or task', () => {
  it('finds the session of an agent node and the node of that session', () => {
    const { sessions, main } = conversation();
    const child = sessions.startChild({ parentId: main.id, startedByCall: CALL, title: 'sub' });

    for (const session of [main, child]) {
      const node = sessions.nodeIdOf(session.id);

      expect(node).toBeDefined();
      expect(node && sessions.sessionIdOf(node)).toBe(session.id);
    }
  });

  it('finds the task that runs a command and the node of that task', () => {
    const { tasks, main } = conversation();
    const { task } = startControlledTask({ tasks, sessionId: main.id, callId: CALL });
    const node = tasks.nodeIdOf(task.id);

    expect(node && tasks.taskIdOf(node)).toBe(task.id);
  });

  it('finds the task of a sub-agent by the agent node its session already is', () => {
    const { sessions, tasks, main } = conversation();
    const child = sessions.startChild({ parentId: main.id, startedByCall: CALL, title: 'sub' });
    const task = tasks.start({
      command: 'sub-agent: sub',
      description: 'sub',
      callId: CALL,
      sessionId: main.id,
      agentSessionId: child.id,
      backgroundKind: 'agent',
      run: () => new Promise(() => undefined),
    });
    const node = sessions.nodeIdOf(child.id);

    expect(node && tasks.taskIdOf(node)).toBe(task.id);
    expect(node && sessions.sessionIdOf(node)).toBe(child.id);
  });

  it('finds no task for a node that has none, and no session for a command', () => {
    const { sessions, tasks, main } = conversation();
    const { task } = startControlledTask({ tasks, sessionId: main.id, callId: CALL });
    const mainNode = sessions.nodeIdOf(main.id);
    const commandNode = tasks.nodeIdOf(task.id);

    expect(mainNode && tasks.taskIdOf(mainNode)).toBeUndefined();
    expect(commandNode && sessions.sessionIdOf(commandNode)).toBeUndefined();
  });

  it('finds nothing for a node id nothing was ever given', () => {
    const { sessions, tasks } = conversation();
    const unknown = nodeIdSchema.parse('zz9');

    expect(sessions.sessionIdOf(unknown)).toBeUndefined();
    expect(tasks.taskIdOf(unknown)).toBeUndefined();
  });

  it('finds no task for a released command', async () => {
    const { tasks, main } = conversation();
    const { task, finish } = startControlledTask({ tasks, sessionId: main.id, callId: CALL });
    const node = tasks.nodeIdOf(task.id);

    finish(0);
    await tasks.nextSettled();
    tasks.takeUnreported();

    expect(tasks.release(task.id)).toBe(true);
    expect(node && tasks.taskIdOf(node)).toBeUndefined();
  });

  it('finds no session for a released sub-agent, and no task once its node is gone', async () => {
    const { sessions, tasks, main } = conversation();
    const child = sessions.startChild({ parentId: main.id, startedByCall: CALL, title: 'sub' });
    const node = sessions.nodeIdOf(child.id);

    tasks.start({
      command: 'sub-agent: sub',
      description: 'sub',
      callId: CALL,
      sessionId: main.id,
      agentSessionId: child.id,
      backgroundKind: 'agent',
      run: () => Promise.resolve({ exitCode: 0 }),
    });
    await tasks.nextSettled();
    tasks.takeUnreported();
    sessions.end({ id: child.id, state: 'completed' });

    expect(sessions.releaseAgent(child.id)).toBe(true);
    expect(node && sessions.sessionIdOf(node)).toBeUndefined();
    // The task is still held, but the node it shared went with the session.
    expect(node && tasks.taskIdOf(node)).toBeUndefined();
  });
});
