import { safeText } from '@sheavly/protocol/view/view-text-safe.utils';
import type { ColumnOfTable, SortOfTable, TableControls } from './catalogue.types.js';
import { alignOf } from './look.utils.js';

/** The `aria-sort` of a column heading: which way it is sorted, `none` for one that can be, and nothing for one that cannot. */
function ariaSortOf(params: {
  column: ColumnOfTable;
  sort: SortOfTable | undefined;
}): 'ascending' | 'descending' | 'none' | undefined {
  const { column, sort } = params;

  if (column.sortable !== true) return undefined;

  if (sort?.by !== column.key) return 'none';

  return sort.dir === 'asc' ? 'ascending' : 'descending';
}

/**
 * The heading of one column: its label, in a button that sorts by it when the column sorts and the
 * table can act, so the keyboard sorts. `aria-sort` says which way the column is sorted, and
 * a heading never draws anything the view did not name.
 */
export function TableHeading(props: {
  column: ColumnOfTable;
  sort: SortOfTable | undefined;
  controls: TableControls | undefined;
}) {
  const { column, sort, controls } = props;
  const ariaSort = ariaSortOf({ column, sort });
  const label = safeText(column.label);

  return (
    <th scope="col" data-align={alignOf(column.align)} {...(ariaSort && { 'aria-sort': ariaSort })}>
      {column.sortable === true && controls !== undefined ? (
        <button
          type="button"
          className="sw-sort"
          data-sort={column.key}
          disabled={controls.pending}
          onClick={(event) => {
            event.preventDefault();
            controls.onSort(column.key);
          }}
        >
          {label}
        </button>
      ) : (
        label
      )}
    </th>
  );
}
