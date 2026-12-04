import {
  BAR_EMPTY,
  BAR_FILLED,
  MS_PER_SECOND,
  SECONDS_PER_MINUTE,
  SPINNER_FRAMES,
} from './migrate.constants.js';

/** `done` of `total` as a whole percent from 0 to 100, rounded down; 0 when there is no total. */
export function percentOf(params: { done: number; total: number }): number {
  const { done, total } = params;

  if (!(total > 0) || !(done > 0)) return 0;

  return Math.min(100, Math.floor((done / total) * 100));
}

/**
 * A bar `width` cells wide with `done` of `total` filled, rounded down so a bar is full only when
 * the work is. `done` past `total` fills it; a `total` of 0 draws it empty.
 */
export function progressBar(params: { done: number; total: number; width: number }): string {
  const { done, total, width } = params;
  const filled = Math.floor((percentOf({ done, total }) / 100) * width);

  return `${BAR_FILLED.repeat(filled)}${BAR_EMPTY.repeat(width - filled)}`;
}

/** The spinner's frame for redraw number `tick`, turning round. */
export function spinnerFrame(tick: number): string {
  return SPINNER_FRAMES[tick % SPINNER_FRAMES.length] ?? '';
}

/** A time as `38s` under a minute and `2m05s` from one; whole seconds, never negative. */
export function formatElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / MS_PER_SECOND));

  if (seconds < SECONDS_PER_MINUTE) return `${String(seconds)}s`;

  const minutes = Math.floor(seconds / SECONDS_PER_MINUTE);
  const rest = String(seconds % SECONDS_PER_MINUTE).padStart(2, '0');

  return `${String(minutes)}m${rest}s`;
}
