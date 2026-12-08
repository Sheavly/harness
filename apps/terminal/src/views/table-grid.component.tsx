import { Box } from 'ink';
import { Fragment } from 'react';
import { terminalBlock } from './safe-lines.utils.js';
import { TableCell } from './table-cell.component.js';
import { cellOf, headerText } from './table-layout.utils.js';
import { TableRowActions } from './table-row-actions.component.js';
import { ViewText } from './view-text.component.js';
import { DIVIDER_MARK, TABLE_GAP_CELLS } from './views.constants.js';
import type { TableData, TableLayout, ViewRenderContext } from './views.types.js';

/**
 * The columns of a grid under a header and a rule: the rule (`─`, text and so there without
 * colour) is what marks the header when styling is off. Each column is as wide as the layout
 * gave it and aligned as its column says.
 */
export function TableGrid(props: {
  table: TableData;
  layout: Extract<TableLayout, { kind: 'grid' }>;
  context: ViewRenderContext;
}) {
  const { table, layout, context } = props;
  const { columns, widths, rows } = layout;
  const widthOf = (at: number) => widths[at] ?? 1;

  return (
    <Box flexDirection="column">
      <Box flexDirection="row" columnGap={TABLE_GAP_CELLS}>
        {columns.map((column, at) => (
          <TableCell
            key={column.key}
            cell={{ kind: 'text', text: headerText({ table, column, columns: widthOf(at) }) }}
            width={widthOf(at)}
            context={context}
            {...(column.align !== undefined && { align: column.align })}
            bold
          />
        ))}
      </Box>
      <ViewText
        text={terminalBlock(
          widths.map((width) => DIVIDER_MARK.repeat(width)).join(' '.repeat(TABLE_GAP_CELLS)),
        )}
        wrap="truncate"
        dim
      />
      {rows.map((row) => (
        <Fragment key={row.id}>
          <Box flexDirection="row" columnGap={TABLE_GAP_CELLS}>
            {columns.map((column, at) => (
              <TableCell
                key={column.key}
                cell={cellOf({ row, key: column.key })}
                width={widthOf(at)}
                context={context}
                {...(column.align !== undefined && { align: column.align })}
              />
            ))}
          </Box>
          <TableRowActions row={row} />
        </Fragment>
      ))}
    </Box>
  );
}
