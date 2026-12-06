import { describe, expect, it } from 'vitest';
import type { ViewComponent } from '@sheavly/protocol/view/view.types';
import { resolve } from '../resolve.utils.js';

const table = {
  type: 'table',
  columns: [
    { key: 'name', label: 'Name', priority: 1 },
    { key: 'kind', label: 'Kind', priority: 2 },
    { key: 'size', label: 'Size', priority: 3, sortable: true },
    { key: 'note', label: 'Note' },
  ],
  rows: [
    { id: 'r1', cells: { name: 'a', kind: 'file', size: '1 KB', note: 'x' } },
    { id: 'r2', cells: { name: 'b', kind: 'dir', size: '2 KB' } },
  ],
  sort: { by: 'size', dir: 'asc' },
};

const columnKeys = (component: ViewComponent) =>
  component.type === 'table' ? component.columns.map(({ key }) => key) : [];

describe('resolve and the width class (spec §8.5)', () => {
  it('hides the priority 3 columns of a table, and their cells, on a narrow surface', () => {
    const result = resolve({ node: table, widthClass: 'narrow' });

    expect(columnKeys(result)).toEqual(['name', 'kind', 'note']);
    expect(result).toMatchObject({
      rows: [
        { id: 'r1', cells: { name: 'a', kind: 'file', note: 'x' } },
        { id: 'r2', cells: { name: 'b', kind: 'dir' } },
      ],
    });
    expect(JSON.stringify(result)).not.toContain('KB');
  });

  it('drops a sort that names a hidden column, since a sort names a column the table has', () => {
    expect(resolve({ node: table, widthClass: 'narrow' })).not.toHaveProperty('sort');
    expect(
      resolve({ node: { ...table, sort: { by: 'name', dir: 'desc' } }, widthClass: 'narrow' }),
    ).toHaveProperty('sort', { by: 'name', dir: 'desc' });
  });

  it.each(['medium', 'wide'] as const)('changes nothing on a %s surface', (widthClass) => {
    expect(resolve({ node: table, widthClass })).toEqual(table);
  });

  it('reaches a table inside a section, a stack and a list', () => {
    const wrapped = {
      type: 'stack',
      children: [
        { type: 'section', title: 'S', children: [table] },
        { type: 'list', items: [table] },
      ],
    };
    const text = JSON.stringify(resolve({ node: wrapped, widthClass: 'narrow' }));

    expect(text).not.toContain('KB');
    expect(text).toContain('"Kind"');
  });

  it('changes nothing else on a narrow surface', () => {
    const tree = {
      type: 'stack',
      children: [
        { type: 'kv', items: [{ label: 'a', value: 'b' }] },
        { type: 'text', content: 'x' },
      ],
    };

    expect(resolve({ node: tree, widthClass: 'narrow' })).toEqual(tree);
  });
});
