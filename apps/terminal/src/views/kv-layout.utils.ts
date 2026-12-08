import { visibleWidth } from '@earendil-works/pi-tui';
import { MAX_KV_ITEMS } from '@sheavly/protocol/view/component.constants';
import type { WidthClass } from '@sheavly/ui-runtime/catalogue/catalogue.types';
import { terminalLine } from './safe-lines.utils.js';
import { inlineWords } from './view-bounds.utils.js';
import { KV_GAP_CELLS, KV_LABEL_MAX_CELLS } from './views.constants.js';
import type { KvItem } from './views.types.js';

/** The items a `kv` draws: the first `MAX_KV_ITEMS`, which the schema already holds it to. */
export function drawnKvItems(items: readonly KvItem[]): readonly KvItem[] {
  return items.slice(0, MAX_KV_ITEMS);
}

/** A label as one escaped row, bounded before anything else is done with it. */
export function kvLabelLine(item: KvItem): string {
  return terminalLine(inlineWords(item.label));
}

/**
 * The cells of the label column and of the gap after it when the labels sit beside their values
 * (`medium` and `wide`): as wide as the widest label, up to the class's limit and never more than
 * half of `columns`, so the values keep at least as much room as the labels. `narrow` has no
 * column: its labels stand above their values.
 */
export function kvColumns(params: {
  items: readonly KvItem[];
  widthClass: WidthClass;
  columns: number;
}): { label: number; gap: number } | undefined {
  const { items, widthClass, columns } = params;

  if (widthClass === 'narrow') return undefined;

  const widest = Math.max(1, ...items.map((item) => visibleWidth(kvLabelLine(item))));
  const label = Math.min(widest, KV_LABEL_MAX_CELLS[widthClass], Math.floor(columns / 2));

  return { label, gap: KV_GAP_CELLS[widthClass] };
}
