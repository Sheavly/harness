import type { WidthClass } from '@sheavly/ui-runtime/catalogue/catalogue.types';
import { NARROW_BELOW_PX, WIDE_FROM_PX } from './views.constants.js';

/** The width class of a container `width` pixels wide; a width that is no number counts as the narrowest. */
export function widthClassOf(width: number): WidthClass {
  if (!(width >= NARROW_BELOW_PX)) return 'narrow';

  return width >= WIDE_FROM_PX ? 'wide' : 'medium';
}
