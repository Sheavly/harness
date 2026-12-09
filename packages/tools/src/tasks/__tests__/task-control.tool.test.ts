import { describe, expect, it, vi } from 'vitest';
import type { TaskInfo } from '@sheavly/protocol/task/task.types';
import { taskIdSchema } from '@sheavly/protocol/task/task.validator';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { SessionRegistry } from '@sheavly/runtime/sessions/sessions.service';
import type { TaskControl } from '@sheavly/runtime/tasks/task-scope.types';
import { TaskRegistry } from '@sheavly/runtime/tasks/tasks.service';
import { startControlledTask } from '@sheavly/runtime/testing/controlled-task.fake';
import { toolRunner } from '@sheavly/testing/tool/tool-runner.fake';
import { controlToolOf } from '../../testing/control-tools.fake.js';
import { createTaskTools } from '../tasks.tool.js';

const CALL = callIdSchema.parse('start-call');
const t1 = taskIdSchema.parse('t1');
const running: TaskInfo = {
  id: t1,
  command: 'wait',
  description: 'waits',
  kind: 'task',
  status: 'running',
  startedAt: 1,
  output: '',
};

/** A `TaskControl` that is not a registry: every call is recorded, and it knows one running task. */
function control() {
  const getOwned = vi.fn<TaskControl['getOwned']>(({ id }) => (id === t1 ? running : undefined));
  const list = vi.fn<TaskControl['list']>(() => [running]);
  const report = vi.fn<TaskControl['report']>(() => undefined);
  const cancel = vi.fn<TaskControl['cancel']>(async () => ({ ...running, status: 'cancelled' }));
  const interrupt = vi.fn<TaskControl['interrupt']>(async () => ({
    ...running,
    status: 'cancelled',
  }));
  const group = vi.fn<TaskControl['group']>();

  return {
    scope: { getOwned, list, report, cancel, interrupt, group } satisfies TaskControl,
    ...{ getOwned, list, report, cancel, group },
  };
}

describe('the task tools over a TaskControl', () => {
  it('asks for the calling session on every read and list', async () => {
    const { scope, getOwned, list, report } = control();
    const session = new SessionRegistry().startMain({ title: 'Main' });
    const run = toolRunner(createTaskTools(scope), session);

    await run('c1', 'task_status', { id: 't1' });
    await run('c2', 'task_status', {});

    expect(getOwned).toHaveBeenCalledWith({ id: t1, sessionId: session.id });
    expect(report).toHaveBeenCalledWith(t1, session.id);
    expect(list).toHaveBeenCalledWith(session.id);
  });

  it('asks for the calling session on a control cancel, and never cancels an unknown node', async () => {
    const { scope, cancel } = control();
    const sessions = new SessionRegistry();
    const tasks = new TaskRegistry(sessions.nodeOwners);
    const session = sessions.startMain({ title: 'Main' });
    const started = startControlledTask({ tasks, sessionId: session.id, callId: CALL }).task;
    const run = toolRunner([controlToolOf(sessions, tasks, scope)], session);

    expect(await run('c1', 'control', { id: 'c99', action: 'cancel' })).toMatchObject({
      isError: true,
    });
    expect(cancel).not.toHaveBeenCalled();

    await run('c2', 'control', { id: tasks.nodeIdOf(started.id) ?? 'none', action: 'cancel' });

    expect(cancel).toHaveBeenCalledWith({ id: started.id, sessionId: session.id });
    await tasks.cancelAll();
  });

  it('groups through the control with the calling session', async () => {
    const { scope, group } = control();
    const session = new SessionRegistry().startMain({ title: 'Main' });
    const result = await toolRunner(createTaskTools(scope), session)('c1', 'await_tasks', {
      ids: ['t1'],
      reason: 'needed next',
    });

    expect(result.isError).toBe(false);
    expect(group).toHaveBeenCalledWith({ ids: [t1], reason: 'needed next', sessionId: session.id });
  });

  it('reads an id the control does not know as not found', async () => {
    const { scope } = control();
    const session = new SessionRegistry().startMain({ title: 'Main' });
    const run = toolRunner(createTaskTools(scope), session);

    expect(await run('c1', 'task_status', { id: 't2' })).toMatchObject({ isError: true });
  });

  it('refuses a call outside a session without touching the control', async () => {
    const { scope, getOwned, list } = control();
    const result = await toolRunner(createTaskTools(scope))('c1', 'task_status', {});

    expect(result.isError).toBe(true);
    expect(getOwned).not.toHaveBeenCalled();
    expect(list).not.toHaveBeenCalled();
  });
});
