import { afterEach, describe, expect, it } from 'vitest';
import { NodeCommands } from '@sheavly/runtime/nodes/node-commands.service';
import { startControlledTask } from '@sheavly/runtime/testing/controlled-task.fake';
import { until } from '@sheavly/testing/wait/until.fake';
import {
  cancelOpenFlows,
  noticeKinds,
  recordingProvider,
  startFlow,
  userPrompt,
} from '../../testing/flow.fake.js';
import { say, WORK_KINDS } from '../../testing/work-kinds.fake.js';
import { runSession } from '../stream-agent.helper.js';

afterEach(cancelOpenFlows);

const [, command] = WORK_KINDS;

/**
 * A run that holds open for its finite work (as a sub-agent's does), with a command it started
 * whose command line has markup in it, and the model's turns: one before the cancel, one after.
 */
async function waitingRun() {
  if (!command) throw new Error('no command kind');

  const flow = startFlow(command);
  const { provider, requests } = recordingProvider([say('Working.'), say('Noted.')]);
  const started = startControlledTask({
    tasks: flow.tasks,
    sessionId: flow.ref.id,
    command: 'echo <b>done</b>',
    description: 'Build',
  });
  const run = runSession({
    ...flow.options,
    holdOpenFor: 'finite',
    provider,
    messages: userPrompt(),
  });

  // The model has finished its first turn and the run waits for the task.
  await until(() => flow.tasks.settleWaiters > 0);

  const commands = new NodeCommands({ sessions: flow.sessions, tasks: flow.tasks });
  const nodeId = flow.tasks.nodeIdOf(started.task.id);

  if (!nodeId) throw new Error('the task has no node');

  return {
    ...flow,
    run,
    requests,
    started,
    cancelAsUser: () => commands.cancel({ nodeId, target: commands.target(nodeId) }),
  };
}

describe('a task the user cancels while the agent waits on it', () => {
  it('reaches the agent that started it: the run goes on to a model call that carries the notice once', async () => {
    const world = await waitingRun();

    await expect(world.cancelAsUser()).resolves.toEqual({ ended: true });

    const result = await world.run;
    const [before, after] = world.requests.map((request) => JSON.stringify(request.messages));

    expect(result.reason).toBe('completed');
    expect(noticeKinds(result.messages)).toEqual(['task-finished']);
    expect(world.requests).toHaveLength(2);
    expect(before).not.toContain('task-finished');
    expect(after?.match(/\[node c\d+ · cancelled/g)).toHaveLength(1);
    // The command line is escaped as in every notice: its markup cannot close the envelope.
    expect(after).not.toContain('<b>');
    expect(world.tasks.list()).toEqual([]);
  });

  it('is not told when the agent cancelled it: the run ends with nothing to report', async () => {
    const world = await waitingRun();

    await world.tasks.cancel(world.started.task.id);

    const result = await world.run;

    expect(result.reason).toBe('completed');
    expect(noticeKinds(result.messages)).toEqual([]);
    expect(world.requests).toHaveLength(1);
    expect(world.tasks.hasDeliveries(world.ref.id)).toBe(false);
  });
});
