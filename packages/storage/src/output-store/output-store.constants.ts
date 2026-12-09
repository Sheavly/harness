export const LOG_EXTENSION = '.log';
export const RECORD_EXTENSION = '.json';

/**
 * At the most logs, this share of the limit (at least one log) is evicted in one go, so a full
 * conversation lists its folder once per batch and not once per command.
 */
export const EVICTION_BATCH_DIVISOR = 10;
