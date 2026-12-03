import type { Writable } from 'node:stream';
import { ReplayOutputError } from '../errors/replay.errors.js';
import type { ReplayOutput } from './replay.types.js';

/** Whether `caughtError` is the reader of a pipe having gone away. */
function isBrokenPipe(caughtError: unknown): boolean {
  return caughtError instanceof Error && 'code' in caughtError && caughtError.code === 'EPIPE';
}

/**
 * A `Write` onto `output` that stops quietly when the reader goes away (`replay … | head`), as a
 * pipe's reader leaving is not a failure of the replay. Any other error of `output` (a full disk)
 * also stops the writing, and is kept for `failure` to return, so the caller reports it the way it
 * reports every failure: thrown from an event handler it would be an uncaught exception instead.
 * Writes are not awaited, so a long replay waits on `drained` between entries: a channel can be
 * hundreds of megabytes, and a slow reader must not make the rest wait in memory. `failure` waits
 * for what was written to reach the output first, since a write's error is only reported then
 * (`> /dev/full` fails late). `gone` says the writing has stopped for good, so the replay stops
 * reading at its next entry instead of reading a conversation nobody will see.
 */
export function writeUntilReaderLeaves(output: Writable): ReplayOutput {
  let stopped = false;
  let failure: ReplayOutputError | undefined;

  output.on('error', (caughtError: unknown) => {
    stopped = true;
    if (isBrokenPipe(caughtError)) return;
    failure ??= new ReplayOutputError(caughtError);
  });

  return {
    write: (text) => {
      if (!stopped) void output.write(text);
    },
    drained: () => {
      if (stopped || !output.writableNeedDrain) return Promise.resolve();

      return new Promise((resolve) => {
        const done = () => {
          output.off('drain', done);
          output.off('error', done);
          output.off('close', done);
          resolve();
        };

        output.once('drain', done);
        output.once('error', done);
        output.once('close', done);
      });
    },
    gone: () => stopped,
    // The error event follows the write's callback, so the check waits one more turn.
    failure: () =>
      new Promise((resolve) => {
        output.write('', () => setImmediate(() => resolve(failure)));
      }),
  };
}
