import { RefusedError } from '../errors/client.errors.js';

/**
 * Runs `answer` (a call to `answerApproval`), and treats an approval that is no longer waiting
 * (`unknown_approval`: someone answered first, or its call was interrupted) as done, not a failure.
 * Every other error is thrown. The one place a UI's answer gets that rule, so none re-implements it.
 */
export async function answerWhileWaiting(answer: () => Promise<void>): Promise<void> {
  try {
    await answer();
  } catch (caughtError) {
    if (caughtError instanceof RefusedError && caughtError.code === 'unknown_approval') return;

    throw caughtError;
  }
}
