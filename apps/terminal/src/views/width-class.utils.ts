import type { WidthClass } from '@sheavly/ui-runtime/catalogue/catalogue.types';
import { NARROW_BELOW_COLUMNS, WIDE_FROM_COLUMNS } from './views.constants.js';

/** The runtime's width class of a terminal `columns` wide: `narrow` under 60, `wide` from 120 (spec §8.1). */
export function widthClassOf(columns: number): WidthClass {
  if (columns < NARROW_BELOW_COLUMNS) return 'narrow';

  return columns >= WIDE_FROM_COLUMNS ? 'wide' : 'medium';
}
