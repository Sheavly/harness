import type { ReactNode } from 'react';
import { safeText } from '@sheavly/protocol/view/view-text-safe.utils';
import type { RenderContext } from '@sheavly/ui-runtime/catalogue/catalogue.types';
import type { CellOfTable } from './catalogue.types.js';
import { formatCell } from './cell-format.utils.js';
import { InlineRuns } from './inline-runs.component.js';

/**
 * What a cell holds, drawn as text: a number in the format of its column, a text as it is, a switch as `true` or `false`, runs as inline text, and a
 * component (a text, progress or link) as the runtime drew it. A cell with nothing in it is empty.
 */
export function TableCell(props: {
  cell: CellOfTable | undefined;
  format: unknown;
  context: RenderContext<ReactNode>;
}) {
  const { cell, format, context } = props;

  if (cell === undefined || cell === null) return null;

  if (typeof cell === 'number') return <>{formatCell({ value: cell, format })}</>;

  if (typeof cell === 'string') return <>{safeText(cell)}</>;

  if (typeof cell === 'boolean') return <>{String(cell)}</>;

  if (Array.isArray(cell)) return <InlineRuns inline={cell} />;

  return <>{context.render(cell)}</>;
}
