import type { ViewComponentOf } from '@sheavly/protocol/view/view.types';
import {
  BAR_EMPTY,
  BAR_FULL,
  BAR_MAX_CELLS,
  BAR_MIN_CELLS,
  BAR_UNKNOWN,
} from './views.constants.js';

type Progress = ViewComponentOf<'progress'>;

/** How far along a progress is, 0 to 1, or `undefined` when it cannot be told (no value, or `done` of a `total` of nothing). */
export function progressFraction(value: Progress['value']): number | undefined {
  if (value === undefined) return undefined;

  if (typeof value === 'number') return value;

  return value.total === 0 ? undefined : value.done / value.total;
}

/** The bar's width in cells: a third of the row, never under `BAR_MIN_CELLS` or over `BAR_MAX_CELLS`. */
export function barCells(columns: number): number {
  return Math.min(BAR_MAX_CELLS, Math.max(BAR_MIN_CELLS, Math.floor(columns / 3)));
}

/**
 * The bar of a progress, in brackets: filled cells rounded down (nothing reads done early),
 * empty ones after; an unknown amount is all `BAR_UNKNOWN`, so it is told from empty by its text.
 */
export function barOfProgress(params: { fraction: number | undefined; cells: number }): string {
  const { fraction, cells } = params;

  if (fraction === undefined) return `[${BAR_UNKNOWN.repeat(cells)}]`;

  const full = Math.min(cells, Math.max(0, Math.floor(fraction * cells)));

  return `[${BAR_FULL.repeat(full)}${BAR_EMPTY.repeat(cells - full)}]`;
}

/** The number beside the bar: a percentage rounded down, `done/total` when the value gives them, `?` when unknown. */
export function progressNumber(value: Progress['value']): string {
  const fraction = progressFraction(value);

  if (fraction === undefined) return '?';

  const percent = `${String(Math.floor(fraction * 100))}%`;

  return typeof value === 'object'
    ? `${percent} (${String(value.done)}/${String(value.total)})`
    : percent;
}
