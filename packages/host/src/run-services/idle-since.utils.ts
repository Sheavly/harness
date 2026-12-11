/**
 * The time a revived sub-agent counts as idle since: the stored time kept within the agent's life,
 * so a stored time in the future reads as `at` (now) and one before it started as `startedAt`. A
 * conversation is stored data, and a clock that jumped must never make an agent look idle for a
 * negative or an endless time. No stored time reads as `at`: it starts counting at the reopen.
 */
export function clampIdleSince(params: {
  stored: number | undefined;
  startedAt: number;
  at: number;
}): number {
  const { stored, startedAt, at } = params;

  if (stored === undefined) return at;

  return Math.min(Math.max(stored, startedAt), at);
}
