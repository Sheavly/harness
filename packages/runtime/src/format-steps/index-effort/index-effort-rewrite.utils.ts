import { EFFORT_KEY, OLD_EFFORT_KEY } from './index-effort.constants.js';

/**
 * An old index with `mode` named `effort`, in the same place among its keys and with the same
 * value, and every other key and value as it was. The values need no mapping: the four a `mode`
 * could hold are the four an `effort` holds. The input is the parsed file, which `oldIndexSchema`
 * has already said is an object.
 */
export function renamedEffort(index: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(index).map(([key, value]) => [key === OLD_EFFORT_KEY ? EFFORT_KEY : key, value]),
  );
}

/** Whether `value` is a plain object, which a parsed index document is when it is anything. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
