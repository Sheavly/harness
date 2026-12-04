/**
 * The pool cannot take the job now: its queue is full, the job waited too long for a worker, or
 * the pool is closed. It says nothing about the bytes, so a caller answers it as "try again".
 */
export class WorkerPoolBusyError extends Error {
  override name = 'WorkerPoolBusyError';

  constructor() {
    super('No worker is free to take this job now.');
  }
}

/** A job was stopped by an abort signal whose reason is not an `Error`; the reason is the `cause`. */
export class WorkerPoolAbortedError extends Error {
  override name = 'WorkerPoolAbortedError';

  constructor(cause: unknown) {
    super('The job was stopped.', { cause });
  }
}
