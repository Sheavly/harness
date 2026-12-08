import { visibleWidth } from '@earendil-works/pi-tui';
import { describe, expect, it } from 'vitest';
import type { ViewComponent } from '@sheavly/protocol/view/view.types';
import { coreSamples } from '@sheavly/ui-runtime/testing/core-samples.fake';
import { strayControls } from '../../markdown/testing/terminal-escapes.fake.js';
import { drawTreeRaw, drawTreeRows } from '../testing/draw-tree.fake.js';
import { withoutOwnEscapes } from '../testing/draw-view.fake.js';

const WIDTHS = [20, 30, 59, 60, 80, 119, 120];
const HOSTILE = 'a\u001b]0;pwn\u0007b\u001b[2Jc\u202Ed\u200Be\u2066f\u0085g\u0000h\uD800i\u2028j';

/** A `log` the schema might refuse (over its limits): hostile input reaches the view unparsed. */
function log(spec: Record<string, unknown>): ViewComponent {
  const component: unknown = { type: 'log', ...spec };

  return component as ViewComponent;
}

function lines(count: number, text = (at: number) => `line ${at}`) {
  return Array.from({ length: count }, (_, at) => ({ text: [{ text: text(at) }] }));
}

describe('log tail', () => {
  it('draws the kit log: its title and its line', () => {
    expect(
      drawTreeRows({ component: coreSamples().log as unknown as ViewComponent, columns: 80 }),
    ).toEqual(['Output', 'compiled 12 files']);
  });

  it('draws the last 20 of 500 lines under a marker that counts the earlier ones', () => {
    const rows = drawTreeRows({ component: log({ lines: lines(500) }), columns: 80 });

    expect(rows).toHaveLength(21);
    expect(rows[0]).toBe('▸ 480 earlier lines');
    expect(rows[1]).toBe('line 480');
    expect(rows.at(-1)).toBe('line 499');
  });

  it('draws 20 lines with no marker, and says one earlier line in the singular', () => {
    expect(drawTreeRows({ component: log({ lines: lines(20) }), columns: 80 })).toHaveLength(20);
    expect(drawTreeRows({ component: log({ lines: lines(21) }), columns: 80 })[0]).toBe(
      '▸ 1 earlier line',
    );
  });

  it('keeps to the tail the log asks for when that is fewer than 20', () => {
    const rows = drawTreeRows({ component: log({ lines: lines(50), tail: 3 }), columns: 80 });

    expect(rows).toEqual(['▸ 47 earlier lines', 'line 47', 'line 48', 'line 49']);
  });

  it('draws a bound source as the runtime hands it: its node, following nothing, ansi unread', () => {
    const source = { kind: 'node-output', node: 'n1' };

    expect(
      drawTreeRows({
        component: log({ title: 'Live', source, ansi: 'sgr', follow: true }),
        columns: 80,
      }),
    ).toEqual(['Live', '(live log: n1)']);
  });

  it('draws each line as one row: a line break in it is a space', () => {
    expect(
      drawTreeRows({ component: log({ lines: [{ text: [{ text: 'a\nb\r\nc' }] }] }), columns: 80 }),
    ).toEqual(['a b c']);
  });
});

describe('log levels', () => {
  const levels = log({
    lines: ['info', 'warning', 'danger'].map((tone) => ({ text: [{ text: tone }], tone })),
  });

  it.each([false, true])('shows each level by a text mark (noColor %s)', (noColor) => {
    expect(drawTreeRows({ component: levels, columns: 80, noColor })).toEqual([
      'ℹ info',
      '⚠ warning',
      '✗ danger',
    ]);
  });

  it('keeps the mark and cuts the text after it to the row', () => {
    const rows = drawTreeRows({
      component: log({ lines: [{ text: [{ text: 'x'.repeat(100) }], tone: 'danger' }] }),
      columns: 30,
    });

    expect(rows).toEqual([`✗ ${'x'.repeat(25)}…`]);
  });
});

describe.each(WIDTHS)('hostile log at %i columns', (columns) => {
  const hostile = {
    'escapes in a line': log({ lines: lines(30, () => HOSTILE) }),
    'a 100,000-character line': log({
      lines: [{ text: [{ text: 'x'.repeat(100_000) }], tone: 'warning' }],
    }),
    'many runs': log({
      lines: [{ text: Array.from({ length: 200 }, () => ({ text: HOSTILE, strong: true })) }],
    }),
    'a title and a source': log({
      title: HOSTILE + 't'.repeat(100_000),
      source: { kind: 'node-output', node: HOSTILE },
    }),
    '500 lines': log({ lines: lines(500, (at) => `${HOSTILE}${at}`) }),
    'unbounded lines': log({ lines: lines(20_000) }),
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
});

describe('ansi in a log line', () => {
  const colored = log({
    lines: [
      {
        text: [
          {
            text: 'ok \u001b[31mred\u001b[0m \u001b]8;;https://evil.example\u0007link\u001b]8;;\u0007',
          },
        ],
      },
    ],
  });

  it('is shown as a code and never interpreted', () => {
    const rows = drawTreeRows({ component: colored, columns: 120 });

    expect(rows).toEqual([
      'ok \\u001b[31mred\\u001b[0m \\u001b]8;;https://evil.example\\u0007link\\u001b]8;;\\u0007',
    ]);
  });

  it('leaves no escape in what the terminal is sent, with colour on or off', () => {
    for (const noColor of [false, true]) {
      const raw = drawTreeRaw({ component: colored, columns: 120, noColor });

      expect(strayControls(withoutOwnEscapes(raw))).toEqual([]);
      expect(raw).not.toContain('\u001b]8;;');
      expect(raw).not.toContain('\u001b[31m');
    }
  });
});
