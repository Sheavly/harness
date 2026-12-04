import type { MigrationDeps } from '../conversations/migrate.types.js';

/**
 * Test-only: the clock, timer and Ctrl+C of a `migrate` the test holds. Time moves only when the
 * test says (`advance`), the repeating timer fires only on `tick`, and `interrupt` is the first
 * Ctrl+C. `terminal` says whether stderr is one.
 */
export function manualMigration(options: {
  terminal: boolean;
  /** The terminal's width; unknown (so 80 is assumed) when left out. */
  columns?: number;
  /** Replaces the Ctrl+C listening (`stop` included) with the process's own, for a test of it. */
  watchInterrupt?: MigrationDeps['watchInterrupt'];
}) {
  let time = 0;
  const timers = new Set<() => void>();
  const interrupted = new AbortController();
  const migration: MigrationDeps = {
    stderrIsTerminal: options.terminal,
    columns: () => options.columns,
    now: () => time,
    repeat: ({ tick }) => {
      timers.add(tick);

      return () => timers.delete(tick);
    },
    watchInterrupt:
      options.watchInterrupt ?? (() => ({ signal: interrupted.signal, stop: () => undefined })),
  };

  return {
    migration,
    /** Moves the clock forward by `ms`. */
    advance: (ms: number) => {
      time += ms;
    },
    /** Fires every repeating timer that is running, once. */
    tick: () => {
      for (const tick of [...timers]) tick();
    },
    /** How many repeating timers run now. */
    running: () => timers.size,
    /** The first Ctrl+C. */
    interrupt: () => interrupted.abort(),
  };
}
