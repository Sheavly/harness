import { sleep } from './driver-timing.helper.js';

/** Whether a process with this id is running. */
export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);

    return true;
  } catch (caughtError) {
    // Only "no such process" means it is gone; "not permitted" means something else holds the id.
    if (caughtError instanceof Error && 'code' in caughtError && caughtError.code === 'ESRCH') {
      return false;
    }

    throw caughtError;
  }
}

/**
 * Kills the browser and everything it started. It leads its own process group, so one signal to
 * the group reaches its renderers and helpers; where groups do not exist the program alone is
 * killed. A process that is already gone is not an error.
 */
export function killProcessTree(pid: number): void {
  try {
    process.kill(process.platform === 'win32' ? pid : -pid, 'SIGKILL');
  } catch (caughtError) {
    if (caughtError instanceof Error && 'code' in caughtError && caughtError.code === 'ESRCH') {
      return;
    }

    throw caughtError;
  }
}

/**
 * Waits up to `graceMs` for the process to end, then kills its tree and waits up to a second more
 * for it to be gone; true when it had to be killed.
 */
export async function endProcess(params: { pid: number; graceMs: number }): Promise<boolean> {
  const { pid, graceMs } = params;
  let deadline = performance.now() + graceMs;
  let killed = false;

  while (isAlive(pid) && !(killed && performance.now() >= deadline)) {
    if (!killed && performance.now() >= deadline) {
      killProcessTree(pid);
      killed = true;
      deadline = performance.now() + 1000;
    }

    await sleep(25);
  }

  return killed;
}
