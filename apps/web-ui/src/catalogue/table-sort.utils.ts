import type { CellOfTable, RowOfTable, SortOfTable } from './catalogue.types.js';
import { ownRead } from './own-read.utils.js';

/** What a cell is sorted by: its number, its text, or nothing for an empty cell or a component, which go last. */
function sortKeyOf(cell: CellOfTable | undefined): number | string | undefined {
  if (typeof cell === 'number' || typeof cell === 'string') return cell;

  if (typeof cell === 'boolean') return Number(cell);

  if (Array.isArray(cell)) return cell.map((run) => run.text).join('');

  return undefined;
}

/**
 * The rows in the order a table sorted here shows them: by the column's number or text (digits in
 * a text count as numbers, so `file2` comes before `file10`), ascending or descending, an empty
 * cell last either way. The view's own order is kept for rows that compare equal. Nothing is
 * sorted when there is no sort, and the rows given are never changed.
 */
export function sortedRows(params: {
  rows: readonly RowOfTable[];
  sort: SortOfTable | undefined;
}): readonly RowOfTable[] {
  const { rows, sort } = params;

  if (sort === undefined) return rows;

  const collator = new Intl.Collator(undefined, { numeric: true });
  const direction = sort.dir === 'desc' ? -1 : 1;
  const keyOf = (row: RowOfTable) => sortKeyOf(ownRead({ record: row.cells, key: sort.by }));

  return [...rows].sort((first, second) => {
    const left = keyOf(first);
    const right = keyOf(second);

    if (left === undefined || right === undefined) {
      if (left === right) return 0;

      return left === undefined ? 1 : -1;
    }

    if (typeof left === 'number' && typeof right === 'number') return direction * (left - right);

    // A number and a text never compare by their digits: numbers come first, so the order is transitive.
    if (typeof left !== typeof right) return direction * (typeof left === 'number' ? -1 : 1);

    return direction * collator.compare(String(left), String(right));
  });
}
