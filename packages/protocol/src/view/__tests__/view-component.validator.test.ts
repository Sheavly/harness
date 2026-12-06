import { describe, expect, it } from 'vitest';
import { CORE_COMPONENT_TYPES } from '../component.constants.js';
import { componentSchema } from '../view-component.validator.js';
import { tableSchema } from '../view-table.validator.js';

type Schema = { safeParse: (value: unknown) => { success: boolean } };
const accepts = (schema: Schema, value: unknown) => schema.safeParse(value).success;
const text = (content: string) => ({ type: 'text', content });
const button = { type: 'button', id: 'b1', label: 'Go', action: { name: 'go' } };

describe('stack, section and list', () => {
  it('nest any core component', () => {
    expect(
      accepts(componentSchema, {
        type: 'stack',
        gap: 'small',
        children: [text('a'), { type: 'divider' }],
      }),
    ).toBe(true);
    expect(
      accepts(componentSchema, {
        type: 'section',
        title: 'T',
        level: 2,
        collapsible: 'closed',
        actions: [button],
        children: [
          { type: 'list', ordered: true, items: [text('a'), { type: 'stack', children: [] }] },
        ],
      }),
    ).toBe(true);
  });

  it('keep an unknown child at any depth as an opaque node, with the extended names too', () => {
    for (const type of ['markdown', 'diff', 'row', 'badge', 'media', 'nope']) {
      expect(accepts(componentSchema, { type: 'stack', children: [{ type }] })).toBe(true);
      expect(
        accepts(componentSchema, {
          type: 'stack',
          children: [{ type: 'stack', children: [{ type }] }],
        }),
      ).toBe(true);
    }
  });

  it('refuse a child whose type is not a well-formed type name', () => {
    for (const type of ['Nope', '', '9x', 'a'.repeat(33), 'has space', 5, null]) {
      expect(accepts(componentSchema, { type: 'stack', children: [{ type }] })).toBe(false);
    }
  });

  it('bound children (100), list items (200) and section actions (4)', () => {
    const many = (count: number) => Array.from({ length: count }, () => text('a'));
    const buttons = (count: number) =>
      Array.from({ length: count }, (_, index) => ({ ...button, id: `b${index}` }));

    expect(accepts(componentSchema, { type: 'stack', children: many(100) })).toBe(true);
    expect(accepts(componentSchema, { type: 'stack', children: many(101) })).toBe(false);
    expect(accepts(componentSchema, { type: 'section', title: 'T', children: many(101) })).toBe(
      false,
    );
    expect(accepts(componentSchema, { type: 'list', items: many(200) })).toBe(true);
    expect(accepts(componentSchema, { type: 'list', items: many(201) })).toBe(false);
    expect(
      accepts(componentSchema, { type: 'section', title: 'T', actions: buttons(4), children: [] }),
    ).toBe(true);
    expect(
      accepts(componentSchema, { type: 'section', title: 'T', actions: buttons(5), children: [] }),
    ).toBe(false);
  });

  it('take only a button as a section action, a level of 1 to 3 and a known collapsible state', () => {
    expect(
      accepts(componentSchema, { type: 'section', title: 'T', actions: [text('a')], children: [] }),
    ).toBe(false);
    expect(accepts(componentSchema, { type: 'section', title: 'T', level: 4, children: [] })).toBe(
      false,
    );
    expect(
      accepts(componentSchema, { type: 'section', title: 'T', collapsible: 'maybe', children: [] }),
    ).toBe(false);
    expect(accepts(componentSchema, { type: 'section', children: [] })).toBe(false);
  });

  it('require their children', () => {
    expect(accepts(componentSchema, { type: 'stack' })).toBe(false);
    expect(accepts(componentSchema, { type: 'list' })).toBe(false);
  });
});

describe('the component union', () => {
  it('is discriminated on type: a missing type or a value that is no component is refused', () => {
    expect(accepts(componentSchema, {})).toBe(false);
    expect(accepts(componentSchema, 'text')).toBe(false);
    expect(accepts(componentSchema, null)).toBe(false);
  });

  it('keeps a well-formed type of another version as an opaque node', () => {
    expect(accepts(componentSchema, { type: 'nope' })).toBe(true);
  });

  it('has no markdown type and no authored diff in the core', () => {
    // Read from the wire they are unknown types, kept opaque; an author's `validateView` refuses them.
    expect(componentSchema.parse({ type: 'markdown', source: '# hi' })).toEqual({
      type: 'markdown',
    });
    expect(CORE_COMPONENT_TYPES).not.toContain('markdown');
    expect(CORE_COMPONENT_TYPES).not.toContain('diff');
  });

  it('lists exactly the 16 core components', () => {
    expect([...CORE_COMPONENT_TYPES].sort()).toEqual(
      [
        'stack',
        'section',
        'divider',
        'text',
        'code',
        'list',
        'table',
        'kv',
        'progress',
        'link',
        'image',
        'log',
        'button',
        'form',
        'choice',
        'confirm',
      ].sort(),
    );
  });

  it('refuses an unknown key on a nested component: the wire is strict everywhere', () => {
    expect(
      accepts(componentSchema, {
        type: 'stack',
        children: [{ type: 'text', content: 'a', style: 'x' }],
      }),
    ).toBe(false);
  });
});

describe('table', () => {
  const columns = [
    { key: 'name', label: 'Name' },
    { key: 'status', label: 'Status', align: 'end', format: 'text', priority: 2, sortable: true },
  ];
  const rows = [{ id: 'r1', cells: { name: 'a', status: 'ok' } }];
  const table = { type: 'table', columns, rows };

  it('has columns and rows, with every cell kind', () => {
    expect(accepts(tableSchema, table)).toBe(true);
    expect(
      accepts(tableSchema, {
        ...table,
        caption: 'C',
        empty: 'none',
        sort: { by: 'name', dir: 'desc' },
        paging: {
          total: 100,
          next: { name: 'next' },
          prev: { name: 'prev' },
          sortAction: { name: 'sort' },
        },
        rows: [
          {
            id: 'r1',
            cells: { name: 'a', status: 5 },
            actions: [button],
          },
          { id: 'r2', cells: { name: true, status: null } },
          {
            id: 'r3',
            cells: {
              name: [{ text: 'x', strong: true }],
              status: { type: 'progress', state: 'done' },
            },
          },
          {
            id: 'r4',
            cells: {
              name: { type: 'link', to: { node: 'a1' } },
              status: { type: 'text', content: 'x' },
            },
          },
        ],
      }),
    ).toBe(true);
  });

  it('refuses a container, a button and a refused link as a cell', () => {
    for (const status of [
      { type: 'stack', children: [] },
      button,
      { type: 'link', to: { url: 'file:///x' } },
    ]) {
      expect(
        accepts(tableSchema, { ...table, rows: [{ id: 'r1', cells: { name: 'a', status } }] }),
      ).toBe(false);
    }
  });

  it('bounds columns (16), rows (500), row actions (3) and column labels (64)', () => {
    const cols = (count: number) =>
      Array.from({ length: count }, (_, index) => ({ key: `c${index}`, label: 'x' }));
    const rowsOf = (count: number) =>
      Array.from({ length: count }, (_, index) => ({ id: `r${index}`, cells: {} }));
    const actions = (count: number) =>
      Array.from({ length: count }, (_, index) => ({ ...button, id: `b${index}` }));

    expect(accepts(tableSchema, { type: 'table', columns: cols(16), rows: [] })).toBe(true);
    expect(accepts(tableSchema, { type: 'table', columns: cols(17), rows: [] })).toBe(false);
    expect(accepts(tableSchema, { type: 'table', columns: [], rows: rowsOf(500) })).toBe(true);
    expect(accepts(tableSchema, { type: 'table', columns: [], rows: rowsOf(501) })).toBe(false);
    expect(
      accepts(tableSchema, { ...table, rows: [{ id: 'r1', cells: {}, actions: actions(3) }] }),
    ).toBe(true);
    expect(
      accepts(tableSchema, { ...table, rows: [{ id: 'r1', cells: {}, actions: actions(4) }] }),
    ).toBe(false);
    expect(
      accepts(tableSchema, {
        type: 'table',
        columns: [{ key: 'a', label: 'a'.repeat(64) }],
        rows: [],
      }),
    ).toBe(true);
    expect(
      accepts(tableSchema, {
        type: 'table',
        columns: [{ key: 'a', label: 'a'.repeat(65) }],
        rows: [],
      }),
    ).toBe(false);
  });

  it('keeps column keys unique, the sort and every cell to a column, and a row id required', () => {
    expect(accepts(tableSchema, { ...table, columns: [columns[0], columns[0]] })).toBe(false);
    expect(accepts(tableSchema, { ...table, sort: { by: 'missing', dir: 'asc' } })).toBe(false);
    expect(accepts(tableSchema, { ...table, rows: [{ id: 'r1', cells: { other: 'x' } }] })).toBe(
      false,
    );
    expect(accepts(tableSchema, { ...table, rows: [{ cells: {} }] })).toBe(false);
  });

  it('refuses an unknown format, align, priority and direction', () => {
    const column = (extra: object) => ({ ...table, columns: [{ key: 'a', label: 'A', ...extra }] });

    expect(accepts(tableSchema, column({ format: 'markdown' }))).toBe(false);
    expect(accepts(tableSchema, column({ align: 'left' }))).toBe(false);
    expect(accepts(tableSchema, column({ priority: 4 }))).toBe(false);
    expect(accepts(tableSchema, column({ priority: 0 }))).toBe(false);
    expect(accepts(tableSchema, { ...table, sort: { by: 'name', dir: 'up' } })).toBe(false);
  });
});
