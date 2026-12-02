/** Resolves when `waiting` does, or rejects with the reason of `signal` if that aborts first. */
function waitUnlessAborted(params: { waiting: Promise<void>; signal: AbortSignal }): Promise<void> {
  const { waiting, signal } = params;

  if (signal.aborted) return Promise.reject(signal.reason as Error);

  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      reject(signal.reason as Error);
    };

    signal.addEventListener('abort', onAbort, { once: true });
    void waiting.then(resolve).finally(() => {
      signal.removeEventListener('abort', onAbort);
    });
  });
}

/**
 * Lets one question to the user be open at a time, in the order they were queued. The user's
 * answer to one question can grant what the next one asks about, so each task reads the grants
 * when its turn comes instead of when it was queued. One queue is shared by every tool that asks
 * about commands for the same permissions, so it is created where those tools are built.
 */
export class AskQueue {
  #tail: Promise<void> = Promise.resolve();

  /**
   * Runs `task` after every task queued before it has finished, and returns its result. Rejects
   * with the reason of `signal` if it aborts while waiting; `task` then never runs. Whatever
   * `task` does, the next one starts only once this one and all before it are done.
   */
  async run<T>(params: { signal: AbortSignal; task: () => Promise<T> }): Promise<T> {
    const { signal, task } = params;
    const before = this.#tail;
    let release: () => void = () => undefined;

    this.#tail = new Promise<void>((resolve) => {
      release = resolve;
    });

    try {
      await waitUnlessAborted({ waiting: before, signal });
      // An abort that lands as the wait ends must not start a question for an interrupted call.
      signal.throwIfAborted();

      return await task();
    } finally {
      // Not at once: a call that gave up waiting must not let the next one overtake those before it.
      void before.then(release);
    }
  }
}
