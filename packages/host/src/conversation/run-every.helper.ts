/**
 * Runs every step in order, one after the other, whether an earlier one threw or not: a cleanup
 * that must not be skipped because another part of it failed. Throws the first failure after the
 * last step has run; a later failure is dropped only because the first is the one the caller sees.
 */
export async function runEvery(steps: readonly (() => void | Promise<void>)[]): Promise<void> {
  const failures: unknown[] = [];

  for (const step of steps) {
    try {
      await step();
    } catch (caughtError) {
      failures.push(caughtError);
    }
  }

  if (failures.length > 0) throw failures[0];
}
