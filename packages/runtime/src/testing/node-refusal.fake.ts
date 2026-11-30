import { NodeError } from '../errors/nodes.errors.js';

/** What `run` throws as a `NodeError`, or undefined when it does not throw. */
export function refusalOf(run: () => unknown): NodeError | undefined {
  try {
    run();
  } catch (caughtError) {
    if (caughtError instanceof NodeError) return caughtError;

    throw caughtError;
  }

  return undefined;
}
