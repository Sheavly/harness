import { PROGRESS_STATES } from '@sheavly/protocol/view/component.constants';
import type { ViewComponentOf } from '@sheavly/protocol/view/view.types';
import { DEFAULT_PROGRESS_STATE, PERCENT_SCALE, PROGRESS_DECIMALS } from './catalogue.constants.js';

/** The state to draw: one of the protocol's four words, else `running`; never a string of a view. */
export function stateOf(state: unknown): (typeof PROGRESS_STATES)[number] {
  return PROGRESS_STATES.find((one) => one === state) ?? DEFAULT_PROGRESS_STATE;
}

/**
 * How far a progress is, 0 to 1, or nothing when it is indeterminate. The wire holds 0 to 1, so
 * this is the second check: a number that is not finite is no value, and one outside 0 to 1 is
 * held to the nearest end, so the bar and the percent never say 700% or NaN%.
 */
export function fractionOf(progress: ViewComponentOf<'progress'>): number | undefined {
  const { value } = progress;

  if (value === undefined) {
    return undefined;
  }

  const fraction = typeof value === 'number' ? value : value.done / value.total;

  if (typeof value !== 'number' && value.total === 0) {
    return 0;
  }

  return Number.isFinite(fraction) ? Math.min(1, Math.max(0, fraction)) : undefined;
}

/** The percent shown, rounded down: a small addition absorbs binary floating point (0.29 is 29%). */
export function percentOf(fraction: number): number {
  return Math.floor((fraction + 1e-9) * PERCENT_SCALE);
}

/** The `value` of the native bar: the fraction in four decimals, a plain number a browser reads. */
export function barValueOf(fraction: number): string {
  return fraction.toFixed(PROGRESS_DECIMALS);
}
