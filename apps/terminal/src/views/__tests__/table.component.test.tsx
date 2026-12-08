import { visibleWidth } from '@earendil-works/pi-tui';
import { describe, expect, it } from 'vitest';
import type { ViewComponent } from '@sheavly/protocol/view/view.types';
import { coreSamples } from '@sheavly/ui-runtime/testing/core-samples.fake';
import { strayControls } from '../../markdown/testing/terminal-escapes.fake.js';
import { drawTreeRaw, drawTreeRows } from '../testing/draw-tree.fake.js';
import { withoutOwnEscapes } from '../testing/draw-view.fake.js';

const WIDTHS = [20, 30, 59, 60, 80, 119, 120];
const HOSTILE = 'a\u001b]0;pwn\u0007b\u001b[2Jc\u202Ed\u200Be\u2066f\u0085g\u0000h\uD800i\u2028j';

type Spec = {
  columns: { key: string; label: string; align?: string; priority?: number }[];
  rows?: { id: string; cells: Record<string, unknown> }[];
  [more: string]: unknown;
};

/** A `table` the schema might refuse (over its limits): hostile input reaches the view unparsed. */
function table(spec: Spec): ViewComponent {
  const component: unknown = { type: 'table', rows: [], ...spec };

  return component as ViewComponent;
}

/** Eight columns `A`..`H` of the given priorities, each cell 20 cells wide, one row. */
function priorities(list: number[]): ViewComponent {
  const keys = list.map((_, at) => String.fromCharCode(65 + at));

  return table({
    columns: keys.map((key, at) => ({ key, label: `Col ${key}`, priority: list[at] ?? 1 })),
    rows: [
      { id: 'r', cells: Object.fromEntries(keys.map((key) => [key, `cell-${key}-xxxxxxxxxxxxx`])) },
    ],
  });
}

describe('the conformance kit table and kv, laid out as spec §8.5 says', () => {
  const kitTable = coreSamples().table as unknown as ViewComponent;
  const kitKv = coreSamples().kv as unknown as ViewComponent;

  it('draws the table as a grid at 120 columns (wide), the caption above the header and its rule', () => {
    expect(drawTreeRows({ component: kitTable, columns: 120 })).toEqual([
      'Files',
      'Name       Size',
      '─────────  ────',
      'readme.md  2 KB',
      'main.ts    9 KB',
    ]);
  });

  it('draws the same grid at 60 columns (medium), every column', () => {
    expect(drawTreeRows({ component: kitTable, columns: 60 })).toEqual([
      'Files',
      'Name       Size',
      '─────────  ────',
      'readme.md  2 KB',
      'main.ts    9 KB',
    ]);
  });

  it('draws the same grid at 59 columns (narrow): a table that fits stays a grid', () => {
    expect(drawTreeRows({ component: kitTable, columns: 59 })).toEqual([
      'Files',
      'Name       Size',
      '─────────  ────',
      'readme.md  2 KB',
      'main.ts    9 KB',
    ]);
  });

  it('draws the kv beside its values at 60 and 120 columns, and stacked at 59', () => {
    expect(drawTreeRows({ component: kitKv, columns: 60 })).toEqual(['Branch  main']);
    expect(drawTreeRows({ component: kitKv, columns: 120 })).toEqual(['Branch   main']);
    expect(drawTreeRows({ component: kitKv, columns: 59 })).toEqual(['Branch:', '  main']);
  });
});

describe('table grid', () => {
  it('aligns each column at start, end or centre, its header with it', () => {
    const aligned = table({
      columns: [
        { key: 'l', label: 'L', align: 'start' },
        { key: 'r', label: 'R', align: 'end' },
        { key: 'm', label: 'M', align: 'center' },
      ],
      rows: [
        { id: 'a', cells: { l: 'a', r: 'b', m: 'c' } },
        { id: 'b', cells: { l: 'aaaa', r: 'bbbb', m: 'ccc' } },
      ],
    });

    expect(drawTreeRows({ component: aligned, columns: 80 })).toEqual([
      'L        R   M',
      '────  ────  ───',
      'a        b   c',
      'aaaa  bbbb  ccc',
    ]);
  });

  it('marks the header with a rule that is text, so it stays without colour', () => {
    const rows = drawTreeRows({
      component: coreSamples().table as unknown as ViewComponent,
      columns: 80,
      noColor: true,
    });
    const raw = drawTreeRaw({
      component: coreSamples().table as unknown as ViewComponent,
      columns: 80,
      noColor: true,
    });

    expect(rows[2]).toBe('─────────  ────');
    expect(raw).toContain('─────────  ────');
  });

  it('shows the sort as ▲ or ▼ on its header and keeps it when the header is cut', () => {
    const sorted = (dir: string) =>
      table({
        columns: [
          { key: 'n', label: 'A header that is long', priority: 1 },
          { key: 'v', label: 'V' },
        ],
        rows: [{ id: 'a', cells: { n: 'x'.repeat(60), v: '1' } }],
        sort: { by: 'n', dir },
      });

    expect(drawTreeRows({ component: sorted('asc'), columns: 60 })[0]).toContain(
      'A header that is long ▲',
    );
    expect(drawTreeRows({ component: sorted('desc'), columns: 60 })[0]).toContain('▼');
  });

  it('tells the sort as a note where there is no header to mark (records)', () => {
    const eight = priorities([1, 1, 1, 1, 1, 1, 1, 1]) as unknown as Record<string, unknown>;
    const named = { ...eight, sort: { by: 'A', dir: 'desc' } } as unknown as ViewComponent;

    expect(drawTreeRows({ component: named, columns: 60 }).at(-1)).toBe('sorted by Col A ▼');
  });

  it('cuts a cell wider than its column, and a header, with …', () => {
    const cell = drawTreeRows({
      component: table({
        columns: [
          { key: 'a', label: 'A' },
          { key: 'b', label: 'B' },
        ],
        rows: [{ id: 'a', cells: { a: 'x'.repeat(200), b: 'y' } }],
      }),
      columns: 60,
    });
    const header = drawTreeRows({
      component: table({
        columns: [{ key: 'a', label: 'H'.repeat(80) }],
        rows: [{ id: 'a', cells: { a: 'x' } }],
      }),
      columns: 60,
    });

    expect(cell[2]).toBe(`${'x'.repeat(54)}…  y`);
    expect(header[0]).toBe(`${'H'.repeat(57)}…`);
  });

  it('draws the caption, the empty text and the paging note', () => {
    const empty = table({
      columns: [{ key: 'a', label: 'A' }],
      caption: 'Cap',
      empty: 'Nothing here',
    });
    const paged = table({
      columns: [{ key: 'a', label: 'A' }],
      rows: [
        { id: 'a', cells: { a: 'x' } },
        { id: 'b', cells: { a: 'y' } },
      ],
      paging: { total: 40 },
    });

    expect(drawTreeRows({ component: empty, columns: 80 })).toEqual(['Cap', 'Nothing here']);
    expect(
      drawTreeRows({ component: table({ columns: [{ key: 'a', label: 'A' }] }), columns: 80 }),
    ).toEqual(['(no rows)']);
    expect(drawTreeRows({ component: paged, columns: 80 }).at(-1)).toBe('rows 1-2 of 40');
  });

  it('reads only the cell a row owns, so a column named constructor stays empty', () => {
    const rows = drawTreeRows({
      component: table({
        columns: [{ key: 'constructor', label: 'C' }],
        rows: [{ id: 'a', cells: {} }],
      }),
      columns: 80,
    });

    expect(rows[2]).toBe('—');
  });
});

describe('priority columns', () => {
  it('hides the lowest priority first (3 before 2), rightmost first, and says how many', () => {
    const rows = drawTreeRows({ component: priorities([1, 1, 2, 2, 3, 3, 3, 3]), columns: 60 });
    const text = rows.join('\n');

    expect(text).toContain('Col A');
    expect(text).toContain('Col F');
    expect(text).not.toContain('Col G');
    expect(text).not.toContain('Col H');
    expect(rows.at(-1)).toBe('+2 columns hidden');
  });

  it('hides priority 2 only when priority 3 is gone, and never priority 1', () => {
    const rows = drawTreeRows({ component: priorities([1, 1, 2, 2, 2, 2, 2, 3]), columns: 60 });
    const text = rows.join('\n');

    expect(text).toContain('Col F');
    expect(text).not.toContain('Col G');
    expect(text).not.toContain('Col H');
    expect(rows.at(-1)).toBe('+2 columns hidden');
  });

  it('keeps the columns of priority 1 and draws records when they do not fit', () => {
    const rows = drawTreeRows({ component: priorities([1, 1, 1, 1, 1, 1, 1, 1]), columns: 60 });

    expect(rows.slice(0, 3)).toEqual([
      'cell-A-xxxxxxxxxxxxx',
      '  Col B: cell-B-xxxxxxxxxxxxx',
      '  Col C: cell-C-xxxxxxxxxxxxx',
    ]);
    expect(rows.join('\n')).not.toContain('hidden');
  });

  it('lays out a column with no priority as priority 1', () => {
    const none = table({
      columns: Array.from({ length: 8 }, (_, at) => ({ key: `k${at}`, label: `Col ${at}` })),
      rows: [
        {
          id: 'r',
          cells: Object.fromEntries(
            Array.from({ length: 8 }, (_, at) => [`k${at}`, 'w'.repeat(20)]),
          ),
        },
      ],
    });

    expect(drawTreeRows({ component: none, columns: 60 })[0]).toBe('w'.repeat(20));
  });
});

describe('table records (when priority 1 does not fit)', () => {
  const people = table({
    columns: [
      { key: 'name', label: 'Name', priority: 1 },
      { key: 'role', label: 'Role', priority: 1 },
      { key: 'mail', label: 'Mail', priority: 1 },
    ],
    rows: [
      { id: 'a', cells: { name: 'Ada', role: 'Engineer', mail: 'ada@ex.com' } },
      { id: 'b', cells: { name: 'Grace', role: 'Admiral' } },
    ],
  });

  it('keeps a narrow table that fits as a grid, and draws records when it does not', () => {
    expect(drawTreeRows({ component: people, columns: 40 })[0]).toBe('Name   Role      Mail');
    expect(drawTreeRows({ component: people, columns: 24 })).toEqual([
      'Ada',
      '  Role: Engineer',
      '  Mail: ada@ex.com',
      '',
      'Grace',
      '  Role: Admiral',
      '  Mail: —',
    ]);
  });

  it('draws at most 10 records and counts the rest', () => {
    const many = table({
      columns: [
        { key: 'n', label: 'N' },
        ...Array.from({ length: 7 }, (_, at) => ({ key: `c${at}`, label: `Col c${at}` })),
      ],
      rows: Array.from({ length: 30 }, (_, at) => ({
        id: `r${at}`,
        cells: { n: `n${at}`, c0: 'v' },
      })),
    });
    const rows = drawTreeRows({ component: many, columns: 30 });

    expect(rows.filter((row) => /^n\d+$/.test(row))).toHaveLength(10);
    expect(rows.at(-1)).toBe('… 20 more rows');
  });
});

describe('cells that are components', () => {
  const cells = table({
    columns: [
      { key: 'a', label: 'Task', priority: 1 },
      { key: 'p', label: 'Progress', priority: 1 },
      { key: 'l', label: 'Link', priority: 2 },
      { key: 't', label: 'Text', priority: 2 },
    ],
    rows: [
      {
        id: 'r1',
        cells: {
          a: 'copy',
          p: { type: 'progress', value: 0.5, state: 'running' },
          l: { type: 'link', label: 'open', to: { url: 'https://example.com/d' } },
          t: { type: 'text', tone: 'danger', content: 'broken' },
        },
      },
    ],
  });

  it('draws the runtime-rendered component in its cell in a grid', () => {
    const text = drawTreeRows({ component: cells, columns: 120, noColor: true }).join('\n');

    expect(text).toContain('50% (running)');
    expect(text).toContain('open');
    expect(text).toContain('<https://example.com/d>');
    expect(text).toContain('✗ broken');
  });

  it('never squeezes a column of components: it leaves out a lower priority one with a note', () => {
    const rows = drawTreeRows({ component: cells, columns: 59, noColor: true });

    expect(rows).toContain('+1 column hidden');
    expect(rows.some((row) => /\[█+░*\]/.test(row))).toBe(true);
  });

  it('draws it after its label in a record where the components do not fit', () => {
    const rows = drawTreeRows({ component: cells, columns: 30, noColor: true });

    expect(rows[0]).toBe('copy');
    expect(rows.join('\n')).toContain('Link:');
    expect(rows.join('\n')).toContain('Text:     ✗ broken');
  });
});

describe.each(WIDTHS)('hostile table at %i columns', (columns) => {
  const sixteen = (cell: unknown) => ({
    columns: Array.from({ length: 16 }, (_, at) => ({
      key: `c${at}`,
      label: at === 0 ? HOSTILE : `Column ${at}`,
      priority: (at % 3) + 1,
    })),
    rows: [
      {
        id: 'h',
        cells: Object.fromEntries(
          Array.from({ length: 16 }, (_, at) => [`c${at}`, at === 0 ? HOSTILE : cell]),
        ),
      },
    ],
  });
  const hostile = {
    'a 100,000-character cell in each of 16 columns': table(sixteen('x'.repeat(100_000))),
    'a 100,000-character header and caption': table({
      caption: HOSTILE + 'c'.repeat(100_000),
      columns: [{ key: 'a', label: 'h'.repeat(100_000) }],
      rows: [{ id: 'a', cells: { a: HOSTILE } }],
    }),
    '500 rows of 16 columns': table({
      ...sixteen('cell'),
      rows: Array.from({ length: 500 }, (_, at) => ({
        id: `r${at}`,
        cells: Object.fromEntries(
          Array.from({ length: 16 }, (__, key) => [`c${key}`, `${HOSTILE}${at}`]),
        ),
      })),
    }),
    'component cells': table({
      columns: [{ key: 'a', label: 'A' }],
      rows: [{ id: 'a', cells: { a: { type: 'link', label: HOSTILE, to: { view: 'a.b' } } } }],
    }),
    runs: table({
      columns: [{ key: 'a', label: 'A' }],
      rows: [
        {
          id: 'a',
          cells: { a: [{ text: HOSTILE, tone: 'danger' }, { text: 'z'.repeat(100_000) }] },
        },
      ],
    }),
  };

  it.each([false, true])('is escaped, fits the row and is bounded (noColor %s)', (noColor) => {
    const started = performance.now();

    for (const [name, component] of Object.entries(hostile)) {
      const raw = withoutOwnEscapes(drawTreeRaw({ component, columns, noColor }));

      expect(strayControls(raw), name).toEqual([]);
      expect(raw.includes('\u2028') || /[\uD800-\uDFFF]/u.test(raw), name).toBe(false);

      for (const row of drawTreeRows({ component, columns, noColor })) {
        expect(visibleWidth(row), `${name}: ${row}`).toBeLessThanOrEqual(columns);
      }
    }

    expect(performance.now() - started).toBeLessThan(8000);
  });
});

describe('table bounds', () => {
  it('draws 20 of 500 rows, then how many more, and the paging note', () => {
    const big = table({
      columns: [
        { key: 'n', label: 'N', align: 'end' },
        { key: 'v', label: 'V' },
      ],
      rows: Array.from({ length: 500 }, (_, at) => ({
        id: `r${at}`,
        cells: { n: at, v: `value ${at}` },
      })),
      paging: { total: 5000 },
    });
    const rows = drawTreeRows({ component: big, columns: 80 });

    expect(rows).toHaveLength(2 + 20 + 2);
    expect(rows[2]).toBe(' 0  value 0');
    expect(rows[21]).toBe('19  value 19');
    expect(rows.slice(-2)).toEqual(['… 480 more rows', 'rows 1-20 of 5000']);
  });

  it('cuts a 100,000-character cell to the column with …', () => {
    const rows = drawTreeRows({
      component: table({
        columns: [{ key: 'a', label: 'A' }],
        rows: [{ id: 'a', cells: { a: 'x'.repeat(100_000) } }],
      }),
      columns: 60,
    });

    expect(rows[2]).toBe(`${'x'.repeat(57)}…`);
  });
});
