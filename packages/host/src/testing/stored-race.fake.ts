import { GatedStore } from './gated-store.fake.js';
import { keptConversation } from './stored-conversation.fake.js';

/** How many microtask turns `drain` lets pass: far more than any chain of the host's awaits. */
const DRAIN_TURNS = 2000;

/** A kept conversation in a store whose calls a test can hold. */
export const storedInGatedStore = async () => keptConversation(new GatedStore());

/** A rename of `title` that has reached the store and is held there until `held.release()`. */
export async function renameInProgress(title: string) {
  const { store, id, conversations } = await storedInGatedStore();
  const held = store.hold('rename');
  const renaming = conversations.renameStored({ id, title });

  await held.reached;

  return { store, id, conversations, held, renaming };
}

/**
 * Follows `promise` without ever rejecting, so a test can see whether it settled and how, and a
 * hang shows as `pending` after `drain` instead of a test timeout. `outcome()` is `pending`,
 * `resolved`, or `rejected:` and the error's reason.
 */
export function watch(promise: Promise<unknown>): { outcome: () => string } {
  let current = 'pending';

  promise.then(
    () => {
      current = 'resolved';
    },
    (caughtError: unknown) => {
      current = `rejected:${reasonOf(caughtError)}`;
    },
  );

  return { outcome: () => current };
}

function reasonOf(caughtError: unknown): string {
  if (typeof caughtError !== 'object' || caughtError === null || !('reason' in caughtError)) {
    return 'unknown';
  }

  return String(caughtError.reason);
}

/** Lets every promise that can settle without a held call do so, by turns of the microtask queue. */
export async function drain(): Promise<void> {
  for (let turn = 0; turn < DRAIN_TURNS; turn += 1) await Promise.resolve();
}
