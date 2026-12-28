/** A signal that never aborts, for a call that is not cancelled. */
export const never = new AbortController().signal;

/** Waits `ms` milliseconds, as a test does to let a page do what it does. */
export function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
