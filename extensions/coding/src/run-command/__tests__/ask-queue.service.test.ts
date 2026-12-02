import { describe, expect, it } from 'vitest';
import { AskQueue } from '../ask-queue.service.js';

/** A task that ends when `finish` is called, and notes when it starts and ends. */
function gatedTask(name: string, log: string[]) {
  let finish: () => void = () => undefined;
  const task = async () => {
    log.push(`${name} start`);
    await new Promise<void>((resolve) => {
      finish = resolve;
    });
    log.push(`${name} end`);

    return name;
  };

  return { task, finish: () => finish() };
}

const never = new AbortController().signal;
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

describe('AskQueue', () => {
  it('runs tasks one at a time, in the order they were queued', async () => {
    const queue = new AskQueue();
    const log: string[] = [];
    const a = gatedTask('a', log);
    const b = gatedTask('b', log);
    const first = queue.run({ signal: never, task: a.task });
    const second = queue.run({ signal: never, task: b.task });

    await tick();
    expect(log).toEqual(['a start']);

    a.finish();
    await tick();
    expect(log).toEqual(['a start', 'a end', 'b start']);

    b.finish();
    expect([await first, await second]).toEqual(['a', 'b']);
  });

  it('runs the next task when one throws', async () => {
    const queue = new AskQueue();
    const failing = queue.run({
      signal: never,
      task: () => Promise.reject(new Error('boom')),
    });
    const next = queue.run({ signal: never, task: () => Promise.resolve('ok') });

    await expect(failing).rejects.toThrow('boom');
    await expect(next).resolves.toBe('ok');
  });

  it('rejects an abort while waiting without running the task, and keeps the order for the rest', async () => {
    const queue = new AskQueue();
    const log: string[] = [];
    const a = gatedTask('a', log);
    const abort = new AbortController();
    const first = queue.run({ signal: never, task: a.task });
    const gaveUp = queue.run({ signal: abort.signal, task: () => Promise.resolve('never') });
    const last = queue.run({
      signal: never,
      task: () => {
        log.push('last start');

        return Promise.resolve('last');
      },
    });

    abort.abort(new Error('interrupted'));
    await expect(gaveUp).rejects.toThrow('interrupted');
    await tick();
    expect(log).toEqual(['a start']); // the last one does not overtake the first

    a.finish();
    await first;
    await expect(last).resolves.toBe('last');
  });

  it('rejects at once for a signal that is already aborted', async () => {
    const queue = new AskQueue();
    const abort = new AbortController();

    abort.abort(new Error('already'));
    await expect(
      queue.run({ signal: abort.signal, task: () => Promise.resolve('x') }),
    ).rejects.toThrow('already');
  });
});
