import { CHUNKS_PER_TURN } from './live.constants.js';
import type { Notifiable, LiveThrow } from './live.types.js';
import { yieldTurn } from './yield-turn.helper.js';

/**
 * Calls the listeners of `following` if something changed since it last did, each on its own: a
 * listener that throws is reported (`listenerErrors`) and the others are still called, and one
 * that was removed by another while this ran is not called.
 */
function notifyListeners(params: {
  following: Notifiable;
  onThrow: (report: LiveThrow) => void;
}): void {
  const { following, onThrow } = params;

  if (!following.dirty) return;

  following.dirty = false;

  for (const subscription of [...following.subscriptions]) {
    if (!following.subscriptions.has(subscription)) continue;

    try {
      subscription.listener();
    } catch (caughtError) {
      onThrow({ kind: 'listenerErrors', thrown: caughtError });
    }
  }
}

/**
 * Notes that what `following` holds changed: its version moves on and its snapshot is dropped, so
 * the next read builds a new one, and its listeners are told at once (`now`) or on the next turn
 * of the event loop (a burst of changes is one notification).
 */
export function markChanged(params: {
  following: Notifiable;
  when: 'now' | 'next-turn';
  onThrow: (report: LiveThrow) => void;
}): void {
  const { following, when, onThrow } = params;

  following.version += 1;
  following.snapshot = undefined;
  following.dirty = true;

  if (when === 'now') {
    notifyListeners({ following, onThrow });

    return;
  }

  if (following.notifying) return;

  following.notifying = true;
  void yieldTurn().then(() => {
    following.notifying = false;
    notifyListeners({ following, onThrow });
  });
}

/**
 * Asks a source to stop (`return`). It is not awaited, since a source that never answers would hold
 * the caller with it, and what it throws is reported (`sourceErrors`), never rethrown.
 */
export function stopIterator(params: {
  iterator: AsyncIterator<unknown> | undefined;
  onThrow: (report: LiveThrow) => void;
}): void {
  const { iterator, onThrow } = params;

  if (!iterator) return;

  void Promise.resolve()
    .then(() => iterator.return?.())
    .catch((caughtError: unknown) => {
      onThrow({ kind: 'sourceErrors', thrown: caughtError });
    });
}

/**
 * Reads an iterator to its end or until `signal` aborts, handing each item to `onItem`. Driven by
 * hand, not `for await`: leaving has to ask the iterator to stop while a `next()` is still
 * pending, which a `for await` loop cannot be asked to do from outside. After `CHUNKS_PER_TURN`
 * items it yields to the event loop, so a source that always has the next item ready cannot hold
 * it for ever.
 */
export async function drainIterator(params: {
  iterator: AsyncIterator<unknown>;
  signal: AbortSignal;
  onItem: (item: unknown) => void;
}): Promise<void> {
  const { iterator, signal, onItem } = params;
  let sinceYield = 0;

  for (;;) {
    const step = await iterator.next();

    if (step.done || signal.aborted) return;

    onItem(step.value);
    sinceYield += 1;

    if (sinceYield >= CHUNKS_PER_TURN) {
      sinceYield = 0;
      await yieldTurn();
    }
  }
}
