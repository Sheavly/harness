import { ConversationsError } from '../errors/conversations.errors.js';

/** Test-only: the reason a call is refused for as a `ConversationsError`, or undefined when it is not. */
export async function refusalReasonOf(run: () => unknown): Promise<string | undefined> {
  try {
    await run();
  } catch (caughtError) {
    if (caughtError instanceof ConversationsError) return caughtError.reason;

    throw caughtError;
  }

  return undefined;
}
