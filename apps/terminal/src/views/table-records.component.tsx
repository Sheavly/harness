import { visibleWidth } from '@earendil-works/pi-tui';
import { Box } from 'ink';
import { TableCell } from './table-cell.component.js';
import { cellOf } from './table-layout.utils.js';
import { cutLine, terminalBlock } from './safe-lines.utils.js';
import { TableRowActions } from './table-row-actions.component.js';
import { limitChars } from './view-bounds.utils.js';
import { INDENT_CELLS, KV_STACKED_LABEL_END } from './views.constants.js';
import type { TableLayout, ViewRenderContext } from './views.types.js';

/**
 * Each row as a small record (spec §8.5, where a grid does not fit): the first column's value as
 * its title, bold, then a `label: value` line for each other column, set in two cells, a blank row
 * between records. Labels and values are cut with `…` to the room they have.
 */
export function TableRecords(props: {
  layout: Extract<TableLayout, { kind: 'records' }>;
  width: number;
  context: ViewRenderContext;
}) {
  const { layout, width, context } = props;
  const [first, ...others] = layout.columns;
  const labels = others.map(({ label }) =>
    terminalBlock(
      `${cutLine({ text: limitChars({ text: label }), columns: width })}${KV_STACKED_LABEL_END}`,
    ),
  );
  const inner = Math.max(width - INDENT_CELLS, 1);
  const labelWidth = Math.min(Math.max(1, ...labels.map(visibleWidth)), Math.floor(inner / 2));
  const valueWidth = Math.max(inner - labelWidth - 1, 1);

  return (
    <Box flexDirection="column" rowGap={1}>
      {first !== undefined &&
        layout.rows.map((row) => (
          <Box key={row.id} flexDirection="column">
            <TableCell
              cell={cellOf({ row, key: first.key })}
              width={width}
              context={context}
              bold
            />
            {others.map((column, at) => (
              <Box key={column.key} paddingLeft={INDENT_CELLS} columnGap={1}>
                <TableCell
                  cell={{ kind: 'text', text: labels[at] ?? terminalBlock('') }}
                  width={labelWidth}
                  context={context}
                  dim
                />
                <TableCell
                  cell={cellOf({ row, key: column.key })}
                  width={valueWidth}
                  context={context}
                />
              </Box>
            ))}
            <TableRowActions row={row} />
          </Box>
        ))}
    </Box>
  );
}
