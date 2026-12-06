import type {
  ListenerRegistry,
  ListenerSubscription,
  PendingNotification,
  RuntimeListener,
} from './runtime.types.js';

/**
 * Adds a listener under `key` as a subscription of its own and returns what takes out that
 * subscription only (the same function subscribed twice is two), leaving no empty entry behind.
 */
export function register<Key>(params: {
  registry: ListenerRegistry<Key>;
  key: Key;
  listener: RuntimeListener;
}): RuntimeListener {
  const { registry, key, listener } = params;
  const subscriptions = registry.get(key) ?? new Set<ListenerSubscription>();
  const subscription: ListenerSubscription = { listener };

  subscriptions.add(subscription);
  registry.set(key, subscriptions);

  return () => {
    subscriptions.delete(subscription);

    if (subscriptions.size === 0 && registry.get(key) === subscriptions) registry.delete(key);
  };
}

/** The subscriptions under each key, each with the set it is in. */
export function listenersOf<Key>(params: {
  registry: ListenerRegistry<Key>;
  keys: readonly Key[];
}): PendingNotification[] {
  const { registry, keys } = params;

  return keys.flatMap((key) => {
    const subscriptions = registry.get(key);

    return subscriptions
      ? [...subscriptions].map((subscription) => ({ subscriptions, subscription }))
      : [];
  });
}

/**
 * Calls each listener of `pending`, one after the other, and isolates them: a listener that throws
 * is handed to `onThrow` (which only counts it) and the rest are still called. One that was
 * unsubscribed meanwhile is skipped, and so is every one left once `isClosed()` says the runtime
 * was closed. A listener may re-enter the runtime: `pending` is a copy, taken before the first call.
 */
export function callListeners(params: {
  pending: readonly PendingNotification[];
  isClosed: () => boolean;
  onThrow: (thrown: unknown) => void;
}): void {
  const { pending, isClosed, onThrow } = params;

  for (const { subscriptions, subscription } of pending) {
    if (isClosed()) return;

    if (!subscriptions.has(subscription)) continue;

    try {
      subscription.listener();
    } catch (caughtError) {
      onThrow(caughtError);
    }
  }
}
