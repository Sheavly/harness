import type { AuthoredTable } from '../authoring/authoring.types.js';
import type {
  DataRow,
  FromRowsOptions,
  RowColumn,
  TableCell,
  TableColumn,
  TableProps,
} from './builders.types.js';

export function table(props: TableProps): AuthoredTable {
  return { ...props, type: 'table' };
}

function columnOf(column: RowColumn): TableColumn {
  return typeof column === 'string' ? { key: column, label: column } : column;
}

/** The row's own values for `keys`: a key the row lacks, or holds as `undefined`, is left out. */
function cellsOf(params: { row: DataRow; keys: readonly string[] }): Record<string, TableCell> {
  const { row, keys } = params;
  const entries = keys.flatMap((key): [string, TableCell][] => {
    const value = Object.hasOwn(row, key) ? row[key] : undefined;

    return value === undefined ? [] : [[key, value]];
  });

  return Object.fromEntries(entries);
}

/**
 * A table from plain data rows. Only the values of the named columns become cells (any other
 * property of a row is left out, so a record can be passed whole). A column given as a key alone
 * is labelled with the key. Row ids come from `options.rowId`, else `r<index>`: a table's rows
 * need an id, and nothing else is derived.
 */
export function tableFromRows(params: {
  rows: readonly DataRow[];
  columns: readonly RowColumn[];
  options?: FromRowsOptions | undefined;
}): AuthoredTable {
  const { rows, columns, options } = params;
  const { rowId, ...rest } = options ?? {};
  const wireColumns = columns.map(columnOf);
  const keys = wireColumns.map(({ key }) => key);

  return {
    ...rest,
    type: 'table',
    columns: wireColumns,
    rows: rows.map((row, index) => ({
      id: rowId ? rowId(row, index) : `r${String(index)}`,
      cells: cellsOf({ row, keys }),
    })),
  };
}
