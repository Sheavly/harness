import { visibleWidth } from '@earendil-works/pi-tui';
import { describe, expect, it } from 'vitest';
import type { ViewComponent } from '@sheavly/protocol/view/view.types';
import { strayControls } from '../../markdown/testing/terminal-escapes.fake.js';
import { withoutOwnEscapes } from '../testing/draw-view.fake.js';
import { drawTreeRaw, drawTreeRows } from '../testing/draw-tree.fake.js';

const WIDTHS = [20, 30, 59, 60, 80, 119, 120];
const HOSTILE = 'a\u001b]0;pwn\u0007b\u001b[2Jc\u202Ed\u200Be\u2066f\u0085g\u0000h\uD800i\u2028j';

/** A component the schema might refuse (over its limits): hostile input reaches the view unparsed. */
const raw = (component: unknown) => component as ViewComponent;

const buttons = (labels: string[]) =>
  labels.map((label, at) => ({
    type: 'button',
    id: `b${at}`,
    label,
    action: { name: 'go' },
    ...(at === 1 && { style: 'danger' }),
  }));

const section = (labels: string[]) =>
  raw({
    type: 'section',
    title: 'Files',
    actions: buttons(labels),
    children: [{ type: 'text', content: 'body' }],
  });

const table = (labels: string[], rows = 2) =>
  raw({
    type: 'table',
    columns: [
      { key: 'n', label: 'Name' },
      { key: 's', label: 'Size', align: 'end' },
    ],
    rows: Array.from({ length: rows }, (_, at) => ({
      id: `r${at}`,
      cells: { n: `file${at}`, s: '2 KB' },
      ...(at === 0 && { actions: buttons(labels) }),
    })),
  });

describe('section actions', () => {
  it('draws up to four, in order, under the title and before the children', () => {
    const rows = drawTreeRows({ component: section(['Add', 'Wipe', 'Hide', 'Open']), columns: 80 });

    expect(rows).toEqual(['## Files', '  [ Add ]  [ ✗ Wipe ]  [ Hide ]  [ Open ]', '  body']);
  });

  it('draws only the four the schema allows when more arrive', () => {
    const rows = drawTreeRows({ component: section(['1', '2', '3', '4', '5', '6']), columns: 80 });

    expect(rows.join('\n')).toContain('[ 4 ]');
    expect(rows.join('\n')).not.toContain('[ 5 ]');
  });

  it('wraps the buttons onto further rows at 30 columns, none lost', () => {
    const rows = drawTreeRows({
      component: section(['Refresh', 'Export', 'Hide', 'Wipe']),
      columns: 30,
    });

    expect(rows.join('\n')).toBe(
      ['## Files', '  [ Refresh ]  [ ✗ Export ]', '  [ Hide ]  [ Wipe ]', '  body'].join('\n'),
    );
  });

  it('draws a section without actions as before', () => {
    const component = raw({ type: 'section', title: 'T', actions: [], children: [] });

    expect(drawTreeRows({ component, columns: 40 })).toEqual(['## T']);
  });
});

describe('table row actions', () => {
  it('draws up to three on a line under their row, the grid as it was', () => {
    const rows = drawTreeRows({ component: table(['Open', 'Delete', 'Copy']), columns: 60 });

    expect(rows).toEqual([
      'Name   Size',
      '─────  ────',
      'file0  2 KB',
      '  [ Open ]  [ ✗ Delete ]  [ Copy ]',
      'file1  2 KB',
    ]);
  });

  it('draws only three when more arrive', () => {
    const rows = drawTreeRows({ component: table(['1', '2', '3', '4']), columns: 60 }).join('\n');

    expect(rows).toContain('[ 3 ]');
    expect(rows).not.toContain('[ 4 ]');
  });

  it('draws them under a record too, where the columns do not fit a grid', () => {
    const wide = raw({
      type: 'table',
      columns: ['a', 'b', 'c'].map((key) => ({ key, label: `Col ${key}` })),
      rows: [
        {
          id: 'r',
          cells: { a: 'x'.repeat(30), b: 'y'.repeat(30), c: 'z'.repeat(30) },
          actions: buttons(['Open']),
        },
      ],
    });
    const rows = drawTreeRows({ component: wide, columns: 20 });

    expect(rows.at(-1)).toBe('  [ Open ]');
    expect(rows[0]).toContain('xxx');
  });

  it('draws 500 rows of three actions in bounded time, 20 rows of them', () => {
    const many = raw({
      type: 'table',
      columns: [{ key: 'n', label: 'Name' }],
      rows: Array.from({ length: 500 }, (_, at) => ({
        id: `r${at}`,
        cells: { n: 'x' },
        actions: buttons(['x'.repeat(100_000), 'y', 'z']),
      })),
    });
    const started = performance.now();
    const rows = drawTreeRows({ component: many, columns: 30 });

    expect(performance.now() - started).toBeLessThan(5000);
    expect(rows.filter((row) => row.includes('[ ✗ y ]'))).toHaveLength(20);
  });
});

describe.each(WIDTHS)('hostile actions at %i columns', (columns) => {
  const hostile = [HOSTILE.repeat(100), 'word '.repeat(20_000), HOSTILE];

  it.each([false, true])('are escaped text no wider than the row (noColor %s)', (noColor) => {
    for (const component of [section(hostile), table(hostile)]) {
      const frame = withoutOwnEscapes(drawTreeRaw({ component, columns, noColor }));

      expect(strayControls(frame)).toEqual([]);
      expect(frame.includes('\u2028') || /[\uD800-\uDFFF]/u.test(frame)).toBe(false);

      for (const row of drawTreeRows({ component, columns, noColor })) {
        expect(visibleWidth(row), row).toBeLessThanOrEqual(columns);
      }
    }
  });
});
