/** Test-only: throws `error`, whatever it is. */
export function failWith(error: unknown): never {
  throw error;
}

/** A rejection reason that is not an `Error`, which a promise may be rejected with all the same. */
const notAnError = (reason: unknown): Error => reason as Error;

async function asyncFailWith(error: unknown): Promise<never> {
  await Promise.resolve();

  throw error;
}

/**
 * Test-only: the ways a listener can fail, each as `[how, what it does, what a reporter must be
 * told]`: it throws an error, a string, `null` or an object that cannot be read, it returns a
 * promise that rejects (with an error or not), it is async and throws, and it returns a thenable
 * whose `then` getter or `then` throws.
 */
export function listenerFailures(): [string, () => unknown, unknown][] {
  const hostile = {
    get message(): string {
      throw new Error('getter');
    },
    toString(): string {
      throw new Error('toString');
    },
  };
  const throwingThenGetter = {
    get then(): never {
      throw new Error('then getter');
    },
  };
  const throwingThen = {
    then: () => {
      throw new Error('then');
    },
  };

  return [
    ['throws an Error', () => failWith(new Error('boom')), new Error('boom')],
    ['throws a string', () => failWith('boom'), 'boom'],
    ['throws null', () => failWith(null), null],
    ['throws an object that cannot be read', () => failWith(hostile), hostile],
    [
      'returns a promise that rejects',
      () => Promise.reject(new Error('later')),
      new Error('later'),
    ],
    ['returns a promise that rejects with null', () => Promise.reject(notAnError(null)), null],
    ['is async and throws', () => asyncFailWith(new Error('async')), new Error('async')],
    [
      'returns a thenable whose then getter throws',
      () => throwingThenGetter,
      new Error('then getter'),
    ],
    ['returns a thenable whose then throws', () => throwingThen, new Error('then')],
  ];
}

/** Test-only: lets the macrotasks a listener's promise or a warning waits on run. */
export async function settled(): Promise<void> {
  for (let turn = 0; turn < 5; turn += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

/**
 * Test-only: watches for what must never happen when a listener fails, an uncaught exception or
 * an unhandled rejection. `start` registers the process handlers, `stop` removes them and empties
 * `escaped`, which holds what reached them. Vitest also fails a run on an unhandled error.
 */
export function escapeWatch() {
  const escaped: unknown[] = [];
  const onEscape = (error: unknown) => escaped.push(error);

  return {
    escaped,
    start: () => {
      process.on('uncaughtException', onEscape);
      process.on('unhandledRejection', onEscape);
    },
    stop: () => {
      process.off('uncaughtException', onEscape);
      process.off('unhandledRejection', onEscape);
      escaped.length = 0;
    },
  };
}
