import { afterEach, describe, expect, it, vi } from 'vitest';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import type { SessionRef } from '@sheavly/protocol/session/session.types';
import { taskIdSchema } from '@sheavly/protocol/task/task.validator';
import { NodeWorkControl } from '@sheavly/runtime/nodes/node-work-control.service';
import { SessionRegistry } from '@sheavly/runtime/sessions/sessions.service';
import { TaskRegistry } from '@sheavly/runtime/tasks/tasks.service';
import { startTaskTool } from '@sheavly/runtime/testing/start-task.fake';
import { toolRunner } from '@sheavly/testing/tool/tool-runner.fake';
import { createAwaitTasksTool } from '../await-tasks.tool.js';

let tasks: TaskRegistry;

/** A main session and one sub-agent session of it, with the tools called as either. */
function setup() {
  const sessions = new SessionRegistry();

  tasks = new TaskRegistry(sessions.nodeOwners);

  const main = sessions.startMain({ title: 'Main' });
  const other = sessions.startChild({
    parentId: main.id,
    startedByCall: callIdSchema.parse('c1'),
    title: 'Other',
  });
  const tools = [
    startTaskTool(tasks),
    createAwaitTasksTool({ nodeControl: new NodeWorkControl({ tasks }) }),
  ];
  const runAs = (session: SessionRef) => toolRunner(tools, session);

  return { run: runAs(main), runAs, main, other };
}

/** Starts a timed task as the main session and gives the node it is. */
async function startNode(run: ReturnType<typeof setup>['run'], id: string, ms = 5_000) {
  await run(id, 'start_task', { ms });

  const task = tasks.list().at(-1);
  const node = task && tasks.nodeIdOf(task.id);

  if (!task || !node) throw new Error('the task did not start');

  return { task, node };
}

const textOf = (result: { role: string; content?: unknown }) =>
  result.role === 'tool' && typeof result.content === 'string' ? result.content : '';

/** A task id as the model would have read it before groups took node ids. */
const TASK_ID_SHAPE = /\bt\d+\b/;

afterEach(async () => {
  await tasks.cancelAll();
  vi.restoreAllMocks();
});

describe('await_tasks', () => {
  it('registers a group immediately, by node id, without waiting for its running members', async () => {
    const { run, main } = setup();
    const first = await startNode(run, 'start1');
    const second = await startNode(run, 'start2');
    const group = vi.spyOn(tasks, 'group');
    const nextSettled = vi.spyOn(tasks, 'nextSettled');
    const started = performance.now();
    const result = await run('group', 'await_tasks', {
      ids: [first.node, second.node],
      reason: '  Compare lint and tests before deciding whether the patch is ready.  ',
    });

    expect(performance.now() - started).toBeLessThan(500);
    expect(result).toMatchObject({ isError: false });
    expect(group).toHaveBeenCalledExactlyOnceWith({
      ids: [first.task.id, second.task.id],
      reason: 'Compare lint and tests before deciding whether the patch is ready.',
      sessionId: main.id,
    });
    expect(nextSettled).not.toHaveBeenCalled();
    expect(tasks.runningCount).toBe(2);
    expect(textOf(result)).toBe(
      `Grouped nodes ${first.node}, ${second.node}. Their results will be delivered together when all members finish.\n` +
        'Reason: Compare lint and tests before deciding whether the patch is ready.\n' +
        'Finish independent work, then end your turn without tool calls; the grouped results wake you once every member has finished. Do not poll.',
    );
    expect(textOf(result)).not.toMatch(TASK_ID_SHAPE);
  });

  it("refuses another session's node without grouping it, and groups it for its starter", async () => {
    const { run, runAs, other } = setup();
    const { node } = await startNode(run, 'start1');
    const group = vi.spyOn(tasks, 'group');
    const input = { ids: [node], reason: 'Use tests to verify the fix.' };
    const refused = await runAs(other)('foreign', 'await_tasks', input);

    expect(refused).toMatchObject({ isError: true });
    expect(textOf(refused)).toContain(`node ${node}`);
    expect(group).not.toHaveBeenCalled();
    expect(await run('own', 'await_tasks', input)).toMatchObject({ isError: false });
  });

  it('refuses a task id, which is no node, and groups nothing', async () => {
    const { run } = setup();
    const { task, node } = await startNode(run, 'start1');
    const group = vi.spyOn(tasks, 'group');
    // A task id is shaped like a node id, so the schema takes it and the node control refuses it.
    const refused = await run('task-id', 'await_tasks', {
      ids: [node, task.id],
      reason: 'Verify the patch.',
    });

    expect(taskIdSchema.parse(task.id)).toBe(task.id);
    expect(refused).toMatchObject({ isError: true });
    expect(textOf(refused)).toContain('No work to group');
    expect(group).not.toHaveBeenCalled();
    expect(
      await run('valid', 'await_tasks', { ids: [node], reason: 'Verify the patch.' }),
    ).toMatchObject({ isError: false });
  });

  it.each([undefined, '', '   ', '\n\t', 42])('requires a nonempty reason: %s', async (reason) => {
    const { run } = setup();
    const { node } = await startNode(run, 'start1');
    const group = vi.spyOn(tasks, 'group');
    const result = await run('invalid', 'await_tasks', { ids: [node], reason });

    expect(result.isError).toBe(true);
    expect(group).not.toHaveBeenCalled();
  });

  it('requires at least one node id, and refuses a value that is no id at all', async () => {
    const { run } = setup();
    const group = vi.spyOn(tasks, 'group');

    for (const ids of [[], ['C 1'], [7]]) {
      const result = await run('bad', 'await_tasks', { ids, reason: 'Verify the patch.' });

      expect(result.isError).toBe(true);
      expect(textOf(result)).not.toMatch(TASK_ID_SHAPE);
    }

    expect(group).not.toHaveBeenCalled();
  });

  it('rejects already grouped nodes without claiming any other member', async () => {
    const { run } = setup();
    const first = await startNode(run, 'start1');
    const second = await startNode(run, 'start2');

    expect(
      await run('first', 'await_tasks', { ids: [first.node], reason: 'Review the first check.' }),
    ).toMatchObject({ isError: false });
    expect(
      await run('overlap', 'await_tasks', {
        ids: [second.node, first.node],
        reason: 'Review both checks.',
      }),
    ).toMatchObject({ isError: true });
    expect(
      await run('second', 'await_tasks', { ids: [second.node], reason: 'Review the second.' }),
    ).toMatchObject({ isError: false });
  });

  it('holds the group until its last member is cancelled', async () => {
    const { run } = setup();
    const first = await startNode(run, 'start1');
    const second = await startNode(run, 'start2');

    await run('group', 'await_tasks', {
      ids: [first.node, second.node],
      reason: 'Use the checks to verify the fix.',
    });

    expect(await tasks.cancel(first.task.id)).toMatchObject({ status: 'cancelled' });
    expect(tasks.takeDeliveries()).toEqual([]);
    await tasks.cancel(second.task.id);
    expect(tasks.takeDeliveries()).toEqual([
      {
        reason: 'Use the checks to verify the fix.',
        tasks: [
          expect.objectContaining({ id: first.task.id, status: 'cancelled' }),
          expect.objectContaining({ id: second.task.id, status: 'cancelled' }),
        ],
      },
    ]);
  });
});

describe('await_tasks refusals name the node, never a task', () => {
  /** Each reason the group refuses, with how to set it up and the node ids to ask for. */
  const reasons = [
    {
      reason: 'empty',
      ids: async () => [],
      expected: undefined,
    },
    {
      reason: 'unknown',
      ids: async () => ['c999'],
      expected: 'No work to group at node c999',
    },
    {
      reason: 'duplicate',
      ids: async (w: ReturnType<typeof setup>) => {
        const { node } = await startNode(w.run, 'dup');

        return [node, node];
      },
      expected: 'Duplicate node',
    },
    {
      reason: 'grouped',
      ids: async (w: ReturnType<typeof setup>) => {
        const { node } = await startNode(w.run, 'grp');

        await w.run('first', 'await_tasks', { ids: [node], reason: 'First group.' });

        return [node];
      },
      expected: 'already belongs to a group',
    },
    {
      reason: 'service',
      ids: async (w: ReturnType<typeof setup>) => {
        const service = tasks.start({
          command: 'serve',
          description: 'serves',
          sessionId: w.main.id,
          backgroundKind: 'service',
          run: ({ signal }) =>
            new Promise((resolve) =>
              signal.addEventListener('abort', () => resolve({ exitCode: 1 })),
            ),
        });

        return [service.nodeId ?? ''];
      },
      expected: 'is a service and cannot be awaited in a group',
    },
    {
      reason: 'delivered',
      ids: async (w: ReturnType<typeof setup>) => {
        const { node } = await startNode(w.run, 'done', 0);

        await tasks.nextSettled();
        expect(tasks.takeDeliveries()).toHaveLength(1);

        return [node];
      },
      expected: 'was already reported and cannot be grouped',
    },
  ];

  it.each(reasons)('for a $reason group', async ({ ids, expected }) => {
    const w = setup();
    const asked = await ids(w);
    const result = await w.run('refused', 'await_tasks', { ids: asked, reason: 'Check it.' });
    const text = textOf(result);

    expect(result).toMatchObject({ isError: true });
    expect(text).not.toMatch(TASK_ID_SHAPE);

    if (expected !== undefined) expect(text).toContain(expected);

    for (const node of asked) {
      expect(text.includes(node)).toBe(true);
    }
  });
});

describe('the await_tasks description', () => {
  const tool = () => createAwaitTasksTool({ nodeControl: new NodeWorkControl({ tasks }) });

  it('says results arrive without it, so one task never needs a group', () => {
    setup();

    expect(tool().description.startsWith('Optional, and rarely needed:')).toBe(true);
    expect(tool().description).toContain(
      'finite background task is delivered to you automatically',
    );
    expect(tool().description).toContain('never call this for one task or just to wait');
    expect(tool().description).toContain('two or more results must reach you together');
    expect(tool().description).toContain('Inspect nodes only for requested updates or diagnosis.');
    expect(tool().description).not.toContain('task_status');
  });

  it('guides useful reasons without policing their wording, and asks for node ids', () => {
    setup();

    expect(tool().description).toContain('future self');
    expect(tool().description).toContain('after a summary');
    expect(tool().description).toContain('Do not use a generic reason');
    expect(tool().inputSchema.shape.ids.description).toBe(
      'Node ids (e.g. c3, from start_agent, run_command or nodes) of the work to group; each must be a node you started, with work still to report, and not already in a group.',
    );
    expect(tool().inputSchema.parse({ ids: ['c1'], reason: 'waiting for results' })).toMatchObject({
      reason: 'waiting for results',
    });
  });
});
