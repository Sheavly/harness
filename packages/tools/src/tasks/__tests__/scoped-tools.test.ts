import { afterEach, describe, expect, it } from 'vitest';
import { toolRunner } from '@sheavly/testing/tool/tool-runner.fake';
import { until } from '@sheavly/testing/wait/until.fake';
import { taskIdSchema } from '@sheavly/protocol/task/task.validator';
import { SessionRegistry } from '@sheavly/runtime/sessions/sessions.service';
import { TaskRegistry } from '@sheavly/runtime/tasks/tasks.service';
import { startParentAndChild } from '@sheavly/runtime/testing/sessions.fake';
import { controlTools } from '../../testing/control-tools.fake.js';

let tasks = new TaskRegistry();

afterEach(async () => {
  await tasks.cancelAll();
});

/** Two sessions of one run, each calling the same tools on the run's one registry. */
function twoSessions() {
  const sessions = new SessionRegistry();
  const { parent, child } = startParentAndChild(sessions);
  const tools = withControl(sessions);

  return { parent: toolRunner(tools, parent), child: toolRunner(tools, child) };
}

/** The shared control tools over a fresh registry for `sessions`; sets the shared `tasks`. */
function withControl(sessions: SessionRegistry) {
  tasks = new TaskRegistry(sessions.nodeOwners);

  return controlTools(sessions, tasks);
}

/** The node the task `t1` is. */
const nodeOfT1 = () => tasks.nodeIdOf(taskIdSchema.parse('t1')) ?? 'none';

describe('task tools on a registry shared by sessions', () => {
  it('lists only the tasks the calling session started', async () => {
    const { parent, child } = twoSessions();

    await parent('p1', 'start_task', { ms: 5_000 });
    await child('c1', 'start_task', { ms: 5_000 });

    const list = await child('c2', 'task_status', {});

    expect(list.role === 'tool' && list.content).toContain('[task t2 · running');
    expect(list.role === 'tool' && list.content).not.toContain('[task t1');
  });

  it('answers a foreign task as unknown, for status and for control cancel', async () => {
    const { parent, child } = twoSessions();

    await parent('p1', 'start_task', { ms: 5_000 });

    const status = await child('c1', 'task_status', { id: 't1' });
    const cancel = await child('c2', 'control', { id: nodeOfT1(), action: 'cancel' });

    expect(status).toMatchObject({ isError: true });
    expect(status.role === 'tool' && status.content).toContain('No task with id t1');
    expect(cancel).toMatchObject({ isError: true });
    expect(cancel.role === 'tool' && cancel.content).toContain(`No node ${nodeOfT1()} below you`);
    expect(tasks.get(taskIdSchema.parse('t1'))?.status).toBe('running');
  });

  it.each([
    ['task_status', {}],
    ['control', { id: 'c1', action: 'cancel' }],
    ['await_tasks', { ids: ['t1'], reason: 'Check the run.' }],
  ])('refuses %s without a session, so it cannot see every session', async (name, input) => {
    const run = toolRunner(withControl(new SessionRegistry()));

    await run('p1', 'start_task', { ms: 5_000 });

    const result = await run('c1', name, input);

    expect(result).toMatchObject({ isError: true });
    expect(result.role === 'tool' && result.content).toContain(
      'only works inside an agent session',
    );
    expect(tasks.get(taskIdSchema.parse('t1'))?.status).toBe('running');
  });

  it('answers a released id of another session like an unknown one', async () => {
    const { parent, child } = twoSessions();

    await parent('p1', 'start_task', { ms: 0 });
    await until(() => tasks.runningCount === 0);
    tasks.takeUnreported();
    tasks.release(taskIdSchema.parse('t1'));

    const released = await child('c1', 'task_status', { id: 't1' });
    const unknown = await child('c2', 'task_status', { id: 't9' });
    const words = (message: typeof released, id: string) =>
      (message.role === 'tool' ? message.content : '').replaceAll(id, 'tN');

    expect(words(released, 't1')).toBe(words(unknown, 't9'));
  });

  it('lets a session cancel its own task', async () => {
    const { child } = twoSessions();

    await child('c1', 'start_task', { ms: 5_000 });

    expect(await child('c2', 'control', { id: nodeOfT1(), action: 'cancel' })).toMatchObject({
      isError: false,
    });
    expect(tasks.get(taskIdSchema.parse('t1'))?.status).toBe('cancelled');
  });
});
