import { visibleWidth } from '@earendil-works/pi-tui';
import { describe, expect, it } from 'vitest';
import type { ViewComponent } from '@sheavly/protocol/view/view.types';
import { strayControls } from '../../markdown/testing/terminal-escapes.fake.js';
import { drawTreeRaw, drawTreeRows } from '../testing/draw-tree.fake.js';
import { withoutOwnEscapes } from '../testing/draw-view.fake.js';

const WIDTHS = [20, 30, 59, 60, 80, 119, 120];
const HOSTILE = 'a\u001b]0;pwn\u0007b\u001b[2Jc\u202Ed\u200Be\u2066f\u0085g\u0000h\uD800i\u2028j';

/** A `kv` the schema might refuse (over its limits): hostile input reaches the view unparsed. */
function kv(items: { label: string; value: unknown }[]): ViewComponent {
  const component: unknown = { type: 'kv', items };

  return component as ViewComponent;
}

const FACTS = kv([
  { label: 'Version', value: '1.4.2' },
  { label: 'Environment', value: 'production' },
]);

describe('kv by width class', () => {
  it('stacks each label above its value at 59 columns (narrow)', () => {
    expect(drawTreeRows({ component: FACTS, columns: 59 })).toEqual([
      'Version:',
      '  1.4.2',
      'Environment:',
      '  production',
    ]);
  });

  it('puts the labels in a column beside the values at 60 columns (medium), two cells apart', () => {
    expect(drawTreeRows({ component: FACTS, columns: 60 })).toEqual([
      'Version      1.4.2',
      'Environment  production',
    ]);
  });

  it('keeps the column at 119 columns (medium) and widens the gap at 120 (wide)', () => {
    expect(drawTreeRows({ component: FACTS, columns: 119 })).toEqual([
      'Version      1.4.2',
      'Environment  production',
    ]);
    expect(drawTreeRows({ component: FACTS, columns: 120 })).toEqual([
      'Version       1.4.2',
      'Environment   production',
    ]);
  });

  it('cuts a label at 20 cells on medium and at 32 on wide, with …', () => {
    const label = 'An uncommonly long label indeed';
    const long = kv([{ label, value: 'v' }]);

    expect(drawTreeRows({ component: long, columns: 100 })).toEqual(['An uncommonly long …  v']);
    expect(drawTreeRows({ component: long, columns: 130 })).toEqual([`${label}   v`]);
  });

  it('wraps a value in its own column, under its first row, and never cuts it', () => {
    const value = 'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu';
    const long = kv([{ label: 'Note', value }]);

    expect(drawTreeRows({ component: long, columns: 60 })).toEqual([
      'Note  alpha beta gamma delta epsilon zeta eta theta iota',
      '      kappa lambda mu',
    ]);
  });

  it('wraps a stacked value under its label, set in two cells', () => {
    const long = kv([{ label: 'Note', value: 'alpha beta gamma delta epsilon' }]);

    expect(drawTreeRows({ component: long, columns: 20 })).toEqual([
      'Note:',
      '  alpha beta gamma',
      '  delta epsilon',
    ]);
  });
});

describe('kv values that are components or runs', () => {
  const value = {
    link: { type: 'link', label: 'open', to: { url: 'https://example.com/d' } },
    progress: { type: 'progress', value: 0.5, state: 'running' },
    text: { type: 'text', tone: 'danger', content: 'broken' },
    runs: [{ text: 'a ' }, { text: 'b', strong: true }],
  };
  const items = Object.entries(value).map(([label, v]) => ({ label, value: v }));

  it.each([59, 60, 120])('draws each in the value cell at %i columns', (columns) => {
    const rows = drawTreeRows({ component: kv(items), columns, noColor: true }).join('\n');

    expect(rows).toContain('open <https://example.com/d>');
    expect(rows).toContain('50% (running)');
    expect(rows).toContain('✗ broken');
    expect(rows).toContain('a b');
  });
});

describe.each(WIDTHS)('hostile kv at %i columns', (columns) => {
  const hostile = {
    both: kv([{ label: HOSTILE, value: HOSTILE }]),
    'huge label': kv([{ label: 'l'.repeat(100_000), value: 'v' }]),
    'huge value': kv([{ label: 'k', value: 'word '.repeat(20_000) }]),
    'huge runs': kv([
      {
        label: 'k',
        value: [{ text: HOSTILE, tone: 'danger' }, { text: 'x'.repeat(100_000) }],
      },
    ]),
    'a component value': kv([
      { label: 'k', value: { type: 'link', label: HOSTILE, to: { view: 'a.b' } } },
    ]),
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

    expect(performance.now() - started).toBeLessThan(5000);
  });

  it('draws 64 items, the most the schema allows, and counts any more', () => {
    const items = Array.from({ length: 70 }, (_, at) => ({ label: `k${at}`, value: 'v' }));
    const rows = drawTreeRows({ component: kv(items), columns, noColor: true });

    expect(rows.filter((row) => row.includes('k'))).toHaveLength(64);
    expect(rows.at(-1)).toBe('… 6 more items');
  });
});
