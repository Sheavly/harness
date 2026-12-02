import type { TaskInfo } from '@sheavly/protocol/task/task.types';
import type { Entry } from './tasks.types.js';

/**
 * Aborts a running task and waits until it has settled; one that already ended is left as it is.
 * `silent` says no notice follows its settling: a cancel that was silenced once stays silent, since
 * its caller knows. Returns the task as it stands.
 */
export async function stopEntry(params: { entry: Entry; silent: boolean }): Promise<TaskInfo> {
  const { entry, silent } = params;

  if (entry.info.status === 'running') {
    entry.silent ||= silent;
    entry.controller.abort();
    await entry.settled;
  }

  return { ...entry.info };
}
