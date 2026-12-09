import { viewId } from '@sheavly/ui-runtime/runtime/runtime-placement.utils';
import type { ResolvedView } from '@sheavly/ui-runtime/runtime/runtime.types';
import { FOOTER_MIN_VIEW_ROWS, FOOTER_VIEW_ROWS_DIVISOR } from './view-placer.constants.js';

/** A view is one instance as long as it keeps the place it was first put at: a put after a removal is another. */
export function instanceId(view: ResolvedView): string {
  return `${viewId(view)}#${String(view.placedAt)}`;
}

/** The rows the footer gives live views on a screen of `screenRows` rows: a third, and never fewer than the least. */
export function footerViewRows(screenRows: number): number {
  return Math.max(FOOTER_MIN_VIEW_ROWS, Math.floor(screenRows / FOOTER_VIEW_ROWS_DIVISOR));
}
