import { describe, expect, it } from 'vitest';
import { taskIdSchema } from '@sheavly/protocol/task/task.validator';
import { TASK_INTERRUPT_REASON } from '../tasks.constants.js';
import { TaskRegistry } from '../tasks.service.js';

/** A task that runs until its signal aborts, and tells what the abort said. */
function abortableTask(tasks: TaskRegistry) {
  const aborted = Promise.withResolvers<unknown>();
  const info = tasks.start({
    command: 'work',
    description: 'Work',
    backgroundKind: 'task',
    run: ({ signal }) =>
      new Promise((resolve) => {
        signal.addEventListener('abort', () => {
          aborted.resolve(signal.reason);
          resolve({ exitCode: 1 });
        });
      }),
  });

  return { id: info.id, reason: aborted.promise };
}

describe('cancelling a task with an abort reason', () => {
  it('aborts the work with that reason and waits for it to settle', async () => {
    const tasks = new TaskRegistry();
    const { id, reason } = abortableTask(tasks);
    const stopped = await tasks.cancel(id, TASK_INTERRUPT_REASON);

    expect(stopped?.status).toBe('cancelled');
    expect(await reason).toBe(TASK_INTERRUPT_REASON);
  });

  it('tells nobody it ended, as a cancel by the agent that started it does not', async () => {
    const tasks = new TaskRegistry();
    const { id } = abortableTask(tasks);

    await tasks.cancel(id, TASK_INTERRUPT_REASON);

    expect(tasks.hasDeliveries()).toBe(false);
  });

  it('leaves a plain cancel with no reason, so the two can be told apart', async () => {
    const tasks = new TaskRegistry();
    const { id, reason } = abortableTask(tasks);

    await tasks.cancel(id);

    expect(await reason).not.toBe(TASK_INTERRUPT_REASON);
  });

  it('leaves a task that already ended as it is, and answers undefined for an unknown id', async () => {
    const tasks = new TaskRegistry();
    const done = tasks.start({
      command: 'quick',
      description: 'Quick',
      backgroundKind: 'task',
      run: async () => ({ exitCode: 0 }),
    });

    await tasks.nextSettled();

    expect((await tasks.cancel(done.id, TASK_INTERRUPT_REASON))?.status).toBe('completed');
    expect(await tasks.cancel(taskIdSchema.parse('t99'), TASK_INTERRUPT_REASON)).toBeUndefined();
  });
});
