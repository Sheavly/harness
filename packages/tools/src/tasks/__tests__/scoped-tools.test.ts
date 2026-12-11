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

describe('node tools on a registry shared by sessions', () => {
  it('answers a foreign node as unknown, for control cancel and for await_tasks', async () => {
    const { parent, child } = twoSessions();

    await parent('p1', 'start_task', { ms: 5_000 });

    const cancel = await child('c1', 'control', { id: nodeOfT1(), action: 'cancel' });
    const group = await child('c2', 'await_tasks', { ids: [nodeOfT1()], reason: 'Check it.' });

    expect(cancel).toMatchObject({ isError: true });
    expect(cancel.role === 'tool' && cancel.content).toContain(`No node ${nodeOfT1()} below you`);
    expect(group).toMatchObject({ isError: true });
    expect(group.role === 'tool' && group.content).toContain(`node ${nodeOfT1()}`);
    expect(tasks.get(taskIdSchema.parse('t1'))?.status).toBe('running');
  });

  it.each([
    ['control', { id: 'c1', action: 'cancel' }],
    ['await_tasks', { ids: ['c1'], reason: 'Check the run.' }],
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

  it('answers the node of a released task of another session like an unknown one', async () => {
    const { parent, child } = twoSessions();

    await parent('p1', 'start_task', { ms: 0 });

    const released = nodeOfT1();

    await until(() => tasks.runningCount === 0);
    tasks.takeUnreported();
    tasks.release(taskIdSchema.parse('t1'));

    const gone = await child('c1', 'await_tasks', { ids: [released], reason: 'Check it.' });
    const unknown = await child('c2', 'await_tasks', { ids: ['c99'], reason: 'Check it.' });
    const words = (message: typeof gone, id: string) =>
      (message.role === 'tool' ? message.content : '').replaceAll(id, 'cN');

    expect(words(gone, released)).toBe(words(unknown, 'c99'));
  });

  it('lets a session cancel its own work', async () => {
    const { child } = twoSessions();

    await child('c1', 'start_task', { ms: 5_000 });

    expect(await child('c2', 'control', { id: nodeOfT1(), action: 'cancel' })).toMatchObject({
      isError: false,
    });
    expect(tasks.get(taskIdSchema.parse('t1'))?.status).toBe('cancelled');
  });
});
