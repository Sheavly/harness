import type { ViewComponent, ViewComponentOf } from '@sheavly/protocol/view/view.types';
import type { WidthClass } from '../catalogue/catalogue.types.js';
import { NARROW_HIDDEN_COLUMN_PRIORITY } from './resolve.constants.js';

/**
 * A table without its least important columns and their cells. A sort on a hidden column goes
 * with it, since a sort must name a column the table has.
 */
function withoutLowPriorityColumns(table: ViewComponentOf<'table'>): ViewComponentOf<'table'> {
  const shown = table.columns.filter(({ priority }) => priority !== NARROW_HIDDEN_COLUMN_PRIORITY);
  const keys = new Set(shown.map(({ key }) => key));
  const { sort, ...rest } = table;

  return {
    ...rest,
    ...(sort !== undefined && keys.has(sort.by) && { sort }),
    columns: shown,
    rows: table.rows.map((row) => ({
      ...row,
      cells: Object.fromEntries(Object.entries(row.cells).filter(([key]) => keys.has(key))),
    })),
  };
}

function narrowed(component: ViewComponent): ViewComponent {
  switch (component.type) {
    case 'stack':
    case 'section':
      return { ...component, children: component.children.map(narrowed) };
    case 'list':
      return { ...component, items: component.items.map(narrowed) };
    case 'table':
      return withoutLowPriorityColumns(component);
    default:
      return component;
  }
}

/**
 * The structural change a width class makes to a resolved tree, the only one the runtime makes
 * (spec §8.5, as far as the catalogue has what it needs): on `narrow` a table hides its priority
 * 3 columns. Everything else about width (a `kv` stacking its label above its value, wrapping) is
 * drawing, which a renderer reads from `context.widthClass`. `medium` and `wide` change nothing.
 */
export function applyWidthClass(params: {
  root: ViewComponent;
  widthClass: WidthClass;
}): ViewComponent {
  const { root, widthClass } = params;

  return widthClass === 'narrow' ? narrowed(root) : root;
}
