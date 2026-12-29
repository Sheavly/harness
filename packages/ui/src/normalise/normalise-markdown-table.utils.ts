import { MAX_TABLE_COLUMNS, MAX_TABLE_ROWS } from '@sheavly/protocol/view/component.constants';
import { MAX_INLINE_RUNS } from '@sheavly/protocol/view/view.constants';
import {
  COLUMN_ALIGNS_BY_MARKDOWN,
  MARKDOWN_COLUMN_LABEL_CHARS,
} from './normalise-markdown.constants.js';
import { MarkdownRefusal } from './normalise-markdown.errors.js';
import type { MarkdownContext, MdTable, MdTableCell } from './normalise-markdown.types.js';
import { inlineRunsIn } from './normalise-markdown-inline.utils.js';

/** A column's label: the header's text on one line, cut to the wire label cap. */
function labelOf(params: { runs: readonly { text: string }[]; index: number }): string {
  const text = params.runs
    .map((run) => run.text)
    .join('')
    .replaceAll(/\s+/g, ' ')
    .trim();

  return text === ''
    ? `Column ${String(params.index + 1)}`
    : text.slice(0, MARKDOWN_COLUMN_LABEL_CHARS);
}

function cellRuns(params: { cell: MdTableCell; context: MarkdownContext }) {
  const runs = inlineRunsIn({ nodes: params.cell.children, context: params.context });

  // Unlike a paragraph, a cell is one value: it cannot be split over several components.
  if (runs.length > MAX_INLINE_RUNS) throw new MarkdownRefusal('too_big');

  return runs;
}

/**
 * A GFM table as a `table` of text columns named by their header. Row ids come from the markdown
 * component's own path, so two tables in one view never share one. Throws `MarkdownRefusal` for a
 * table over the wire's column or row cap, or a cell of more runs than one value may hold.
 */
export function tableComponent(params: { node: MdTable; context: MarkdownContext }) {
  const { node, context } = params;
  const [header, ...body] = node.children;
  const headerCells = header?.children ?? [];

  if (headerCells.length > MAX_TABLE_COLUMNS || body.length > MAX_TABLE_ROWS) {
    throw new MarkdownRefusal('too_big');
  }

  const keys = headerCells.map((_, index) => `c${String(index)}`);
  const columns = headerCells.map((cell, index) => ({
    key: `c${String(index)}`,
    label: labelOf({ runs: cellRuns({ cell, context }), index }),
    format: 'text' as const,
    ...(node.align?.[index] ? { align: COLUMN_ALIGNS_BY_MARKDOWN[node.align[index]] } : {}),
  }));
  const tableId = `${context.idPrefix}-t${String(context.tables.count)}`;

  context.tables.count += 1;

  const rows = body.map((row, rowIndex) => ({
    id: `${tableId}-r${String(rowIndex)}`,
    cells: Object.fromEntries(
      keys.map((key, index) => {
        const cell = row.children[index];
        const runs = cell === undefined ? [] : cellRuns({ cell, context });

        return [key, runs.length === 0 ? '' : runs];
      }),
    ),
  }));

  return { type: 'table' as const, columns, rows };
}
