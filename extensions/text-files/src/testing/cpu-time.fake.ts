/**
 * The CPU time `work` takes, in milliseconds, user and system together. It does not count time the
 * process spends waiting, so a loaded machine moves it far less than a wall clock.
 */
export function cpuMilliseconds(work: () => unknown): number {
  const before = process.cpuUsage();

  work();

  const { user, system } = process.cpuUsage(before);

  return (user + system) / 1000;
}

/** The same for work that is asynchronous. */
export async function cpuMillisecondsAsync(work: () => Promise<unknown>): Promise<number> {
  const before = process.cpuUsage();

  await work();

  const { user, system } = process.cpuUsage(before);

  return (user + system) / 1000;
}
