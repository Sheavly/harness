import { NO_ROWS_TEXT } from '@sheavly/protocol/view/view-text.constants';
import { ACTIONS_HEADING, SCREEN_READER_CLASS } from './catalogue.constants.js';
import type { TableGridProps } from './catalogue.types.js';
import { InlineRuns } from './inline-runs.component.js';
import { ActionError } from './action-error.component.js';
import { useSlotToken } from './slot-token.helper.js';
import { TableHeading } from './table-heading.component.js';
import { TablePager } from './table-pager.component.js';
import { TableRowView } from './table-row.component.js';
import { sortedRows } from './table-sort.utils.js';

/**
 * A table as HTML: a real `table` with a caption, in a region that scrolls on its own and takes
 * the keyboard, so a wide table never pushes the page. Headings say their column (`th scope`), the
 * first column heads its row, and a sortable column is a button. Rows are in the order the sort
 * says unless the view sorts on the server (`sortAction`), when they are as the view gave them.
 * Without controls (a table with no id) it is drawn inert: nothing to press, nothing sent.
 */
export function TableGrid(props: TableGridProps) {
  const { component, context, sort, controls } = props;
  const captionToken = useSlotToken('caption');
  const { columns, paging } = component;
  const sortsHere = paging?.sortAction === undefined;
  const rows = sortsHere ? sortedRows({ rows: component.rows, sort }) : component.rows;
  const hasActions = rows.some((row) => (row.actions ?? []).length > 0);

  return (
    <div
      className="sw-table"
      data-width={context.widthClass}
      {...(component.id !== undefined && { 'data-component': component.id })}
    >
      <div
        className="sw-table-scroll"
        role="region"
        tabIndex={0}
        {...(component.caption !== undefined && { 'aria-labelledby': captionToken })}
      >
        <table className="sw-table-grid">
          {component.caption !== undefined && (
            <caption id={captionToken}>
              <InlineRuns inline={component.caption} plain />
            </caption>
          )}
          <thead>
            <tr>
              {columns.map((column) => (
                <TableHeading key={column.key} column={column} sort={sort} controls={controls} />
              ))}
              {hasActions && (
                <th scope="col">
                  <span className={SCREEN_READER_CLASS}>{ACTIONS_HEADING}</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <TableRowView
                key={row.id}
                row={row}
                columns={columns}
                context={context}
                hasActions={hasActions}
              />
            ))}
          </tbody>
        </table>
      </div>
      {rows.length === 0 && (
        <p className="sw-table-empty">
          {component.empty === undefined ? NO_ROWS_TEXT : <InlineRuns inline={component.empty} />}
        </p>
      )}
      {controls !== undefined && paging !== undefined && (
        <TablePager paging={paging} controls={controls} />
      )}
      <ActionError error={controls?.error} />
    </div>
  );
}
