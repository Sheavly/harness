import type { Entry, TaskObserver, TaskUpdate } from './tasks.types.js';

/** Tells every observer of a registry that `entry`'s task started or ended, with a copy of its info. */
export function notifyObservers(params: {
  observers: Iterable<TaskObserver>;
  entry: Entry;
  type: TaskUpdate['type'];
}): void {
  const { observers, entry, type } = params;

  for (const observer of observers) {
    observer({
      update: { type, task: { ...entry.info } },
      ...(entry.sessionId && { sessionId: entry.sessionId }),
      nodeId: entry.nodeId,
    });
  }
}
