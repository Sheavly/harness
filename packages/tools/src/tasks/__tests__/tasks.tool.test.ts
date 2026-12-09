import { afterEach, describe, expect, it } from 'vitest';
import type { TaskId } from '@sheavly/protocol/task/task.types';
import { SessionRegistry } from '@sheavly/runtime/sessions/sessions.service';
import { TaskRegistry } from '@sheavly/runtime/tasks/tasks.service';
import { toolRunner } from '@sheavly/testing/tool/tool-runner.fake';
import { until } from '@sheavly/testing/wait/until.fake';
import { controlTools } from '../../testing/control-tools.fake.js';
import { taskIdSchema } from '@sheavly/protocol/task/task.validator';
import { taskStatusResponse } from '../tasks.prompt.js';

const t1 = taskIdSchema.parse('t1');

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let tasks: TaskRegistry;

afterEach(async () => {
  await tasks.cancelAll();
});

/**
 * The task tools next to `start_task`, which starts timed tasks (no workspace or process), called
 * as one session: the task tools refuse a call that has none.
 */
function setup() {
  const sessions = new SessionRegistry();

  tasks = new TaskRegistry(sessions.nodeOwners);

  const session = sessions.startMain({ title: 'Main' });
  const tools = controlTools(sessions, tasks);
  const nodeOf = (id: TaskId) => tasks.nodeIdOf(id) ?? 'none';

  return { run: toolRunner(tools, session), nodeOf };
}

describe('control cancel and task_status', () => {
  it('preserves factual snapshots and adds the exact guidance only while running', () => {
    setup();
    const content = 'prepared factual snapshot';

    expect(taskStatusResponse({ content, running: false })).toBe(content);
    expect(taskStatusResponse({ content, running: true })).toBe(
      content +
        '\nSnapshot only; inspect for requested updates or diagnosis, not waiting. Do not poll. Grouped results arrive together when all members finish. Finish independent work, then end your turn without tool calls to wait for required task results. Services do not need to exit before you finish.',
    );
  });

  it("control cancel stops a task, and it isn't reported back as a completion", async () => {
    const { run, nodeOf } = setup();

    await run('c1', 'start_task', { ms: 5_000 });
    expect(await run('c2', 'control', { id: nodeOf(t1), action: 'cancel' })).toMatchObject({
      isError: false,
    });
    expect(tasks.get(t1)).toMatchObject({ status: 'cancelled', exitCode: null });
    expect(tasks.takeUnreported()).toEqual([]); // the canceller already knows
  });

  it('task_status lists tasks, or shows one with its output', async () => {
    const { run } = setup();

    await run('c1', 'start_task', { ms: 0, output: 'hi\n' });
    await run('c2', 'start_task', { ms: 5_000 });
    await until(() => tasks.get(t1)?.status === 'completed');

    const list = await run('s1', 'task_status', {});

    expect(list.role === 'tool' && list.content).toMatch(
      /\[task t1 · completed · exit code 0 · .*\] \$ wait 0ms/,
    );
    expect(list.role === 'tool' && list.content).toMatch(
      /\[task t2 · running · .*\] \$ wait 5000ms/,
    );

    const one = await run('s2', 'task_status', { id: 't1' });

    expect(one.role === 'tool' && one.content).toContain('hi');
  });

  it('every running snapshot explains how to yield instead of polling', async () => {
    const { run } = setup();

    await run('start', 'start_task', { ms: 5_000 });

    for (const id of ['first', 'again']) {
      const result = await run(id, 'task_status', { id: 't1' });

      expect(result.role === 'tool' && result.content).toContain('Do not poll');
      expect(result.role === 'tool' && result.content).toContain(
        'end your turn without tool calls',
      );
    }

    const listed = await run('list', 'task_status', {});

    expect(listed.role === 'tool' && listed.content).toContain('Do not poll');
    expect(tasks.get(t1)?.status).toBe('running');
    expect(tasks.hasPendingTasks()).toBe(true);
  });

  it("unknown ids are errors, finished tasks can't be cancelled", async () => {
    const { run, nodeOf } = setup();

    expect(await run('s', 'task_status', { id: 't9' })).toMatchObject({ isError: true });
    expect(await run('c', 'control', { id: 'c99', action: 'cancel' })).toMatchObject({
      isError: true,
    });

    await run('c1', 'start_task', { ms: 0 });
    await until(() => tasks.runningCount === 0);
    const result = await run('c2', 'control', { id: nodeOf(t1), action: 'cancel' });

    expect(result.role === 'tool' && result.content).toContain('already ended (completed)');
  });

  it('answers a released id and one that never existed with the same words', async () => {
    const { run, nodeOf } = setup();

    await run('c1', 'start_task', { ms: 0 });
    await until(() => tasks.runningCount === 0);
    tasks.takeUnreported();

    const releasedNode = nodeOf(t1);

    tasks.release(t1);

    const cases = [
      ['s', 'task_status', { id: 't1' }, { id: 't9' }, 'No task with id tN'],
      [
        'c',
        'control',
        { id: releasedNode, action: 'cancel' },
        { id: 'c99', action: 'cancel' },
        'No node cN below you',
      ],
    ] as const;

    for (const [id, tool, releasedInput, unknownInput, expected] of cases) {
      const released = await run(id, tool, releasedInput);
      const unknown = await run(`${id}9`, tool, unknownInput);

      const words = (message: typeof released, ref: string) =>
        (message.role === 'tool' ? message.content : '').replaceAll(
          ref,
          tool === 'control' ? 'cN' : 'tN',
        );

      expect(released).toMatchObject({ isError: true });
      expect(unknown).toMatchObject({ isError: true });
      expect(words(released, releasedInput.id)).toContain(expected);
      expect(words(released, releasedInput.id)).toBe(words(unknown, unknownInput.id));
    }
  });
});

describe('TaskRegistry', () => {
  it('reports each finished task once, in the order they finished', async () => {
    tasks = new TaskRegistry();
    const after = (ms: number, exitCode: number) => () => sleep(ms).then(() => ({ exitCode }));

    tasks.start({ command: 'slow', description: 'slow', run: after(80, 0) });
    tasks.start({ command: 'fast', description: 'fast', run: after(10, 1) });

    await until(() => tasks.runningCount === 0);
    expect(tasks.takeUnreported().map((t) => [t.command, t.status])).toEqual([
      ['fast', 'failed'],
      ['slow', 'completed'],
    ]);
    expect(tasks.takeUnreported()).toEqual([]);
  });

  it('a task that throws is failed with the error message', async () => {
    tasks = new TaskRegistry();
    tasks.start({
      command: 'x',
      description: 'x',
      run: async () => Promise.reject(new Error('spawn ENOENT')),
    });
    await until(() => tasks.runningCount === 0);
    expect(tasks.get(t1)).toMatchObject({ status: 'failed', error: 'spawn ENOENT' });
  });

  it('returns snapshots, not live objects', () => {
    tasks = new TaskRegistry();
    const info = tasks.start({
      command: 'x',
      description: 'x',
      run: ({ signal: s }) =>
        new Promise((resolve) => s.addEventListener('abort', () => resolve({ exitCode: null }))),
    });

    info.status = 'completed';
    expect(tasks.get(t1)?.status).toBe('running');
  });
});
