import { describe, expect, it } from 'vitest';
import type { CellOfTable, RowOfTable } from '../catalogue.types.js';
import { sortedRows } from '../table-sort.utils.js';
import { componentIdSchema } from '@sheavly/protocol/view/view.validator';

const rowOf = (id: string, cell: CellOfTable | undefined): RowOfTable => ({
  id: componentIdSchema.parse(id),
  cells: cell === undefined ? {} : { key: cell },
});
const order = (rows: readonly RowOfTable[]) => rows.map((row) => row.id);

describe('rows are sorted by the cell of the column, in the order the view gave to equals', () => {
  const rows = [rowOf('a', 10), rowOf('b', 9), rowOf('c', 10), rowOf('d', undefined)];

  it('keeps the rows as they are when there is no sort, and never changes the rows it is given', () => {
    expect(sortedRows({ rows, sort: undefined })).toBe(rows);

    sortedRows({ rows, sort: { by: 'key', dir: 'asc' } });

    expect(order(rows)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('sorts numbers as numbers in both directions, with an empty cell last either way', () => {
    expect(order(sortedRows({ rows, sort: { by: 'key', dir: 'asc' } }))).toEqual([
      'b',
      'a',
      'c',
      'd',
    ]);
    expect(order(sortedRows({ rows, sort: { by: 'key', dir: 'desc' } }))).toEqual([
      'a',
      'c',
      'b',
      'd',
    ]);
  });

  it('sorts a text by its digits as numbers, a switch as 0 or 1 and runs by their text', () => {
    const texts = [rowOf('a', 'file10'), rowOf('b', 'file9'), rowOf('c', [{ text: 'file1' }])];

    expect(order(sortedRows({ rows: texts, sort: { by: 'key', dir: 'asc' } }))).toEqual([
      'c',
      'b',
      'a',
    ]);

    const flags = [rowOf('a', true), rowOf('b', false)];

    expect(order(sortedRows({ rows: flags, sort: { by: 'key', dir: 'asc' } }))).toEqual(['b', 'a']);
  });

  it('puts numbers before texts when a column holds both, so the order is the same whatever the input order', () => {
    const mixed = [rowOf('a', '10'), rowOf('b', 9), rowOf('c', '9'), rowOf('d', 100)];
    const reversed = [...mixed].reverse();
    const sort = { by: 'key', dir: 'asc' } as const;

    expect(order(sortedRows({ rows: mixed, sort }))).toEqual(['b', 'd', 'c', 'a']);
    expect(order(sortedRows({ rows: reversed, sort }))).toEqual(['b', 'd', 'c', 'a']);
  });

  it('reads a column called constructor as the row’s own cell, never the prototype’s', () => {
    expect(order(sortedRows({ rows, sort: { by: 'constructor', dir: 'asc' } }))).toEqual([
      'a',
      'b',
      'c',
      'd',
    ]);
  });
});
