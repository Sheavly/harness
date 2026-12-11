/** The sweeper never looks more often than this, however short the time an idle agent may stay. */
export const MIN_SWEEP_INTERVAL_MS = 1_000;

/** The sweeper looks at least this often, however long the time: a close is late by at most this. */
export const MAX_SWEEP_INTERVAL_MS = 60_000;

/** The sweeper looks this many times in the time an idle agent may stay idle, within the bounds. */
export const SWEEPS_PER_TIMEOUT = 4;
