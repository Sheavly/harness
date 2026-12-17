import { Fragment, type ReactNode } from 'react';
import type { RenderContext } from '@sheavly/ui-runtime/catalogue/catalogue.types';
import type { ColumnOfTable, RowOfTable } from './catalogue.types.js';
import { alignOf } from './look.utils.js';
import { ownRead } from './own-read.utils.js';
import { TableCell } from './table-cell.component.js';

/**
 * One row: a cell for each column the table kept (in the order of the columns, never of the row),
 * the first one the heading of its row, and the buttons of the row last. A cell the row does not
 * hold is empty, and a key is read as the row's own entry only.
 */
export function TableRowView(props: {
  row: RowOfTable;
  columns: readonly ColumnOfTable[];
  context: RenderContext<ReactNode>;
  hasActions: boolean;
}) {
  const { row, columns, context, hasActions } = props;

  return (
    <tr>
      {columns.map((column, index) => {
        const cell = (
          <TableCell
            cell={ownRead({ record: row.cells, key: column.key })}
            format={column.format}
            context={context}
          />
        );

        if (index === 0) {
          return (
            <th key={column.key} scope="row" data-align={alignOf(column.align)}>
              {cell}
            </th>
          );
        }

        return (
          <td key={column.key} data-align={alignOf(column.align)}>
            {cell}
          </td>
        );
      })}
      {hasActions && (
        <td className="sw-table-actions">
          {(row.actions ?? []).map((action, index) => (
            // The buttons are the row's own, in a fixed order.
            <Fragment key={index}>{context.render(action)}</Fragment>
          ))}
        </td>
      )}
    </tr>
  );
}
