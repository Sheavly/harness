import { visibleWidth } from '@earendil-works/pi-tui';
import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import type { ViewComponentOf } from '@sheavly/protocol/view/view.types';
import type { ViewOwner } from '@sheavly/protocol/views/views.types';
import { ViewOwnerContext } from '@sheavly/ui-react/live/view-owner.helper';
import type { LiveParams, LiveSnapshot, LiveStatus } from '@sheavly/ui-runtime/live/live.types';
import { strayControls } from '../../markdown/testing/terminal-escapes.fake.js';
import { drawRaw, drawRows, withoutOwnEscapes } from '../testing/draw-view.fake.js';
import { LiveLinesProvider } from '../live-lines.component.js';
import type { LiveLinesReader } from '../live-lines.types.js';
import { LogView } from '../log.component.js';

const OWNER: ViewOwner = { by: 'extension', extension: 'build' };

function boundLog(extra: Record<string, unknown> = {}): ViewComponentOf<'log'> {
  const component: unknown = {
    type: 'log',
    title: 'Output',
    source: { kind: 'node-output', node: 'c1' },
    ...extra,
  };

  return component as ViewComponentOf<'log'>;
}

function snapshotOf(status: LiveStatus, lines: readonly string[] = []): LiveSnapshot {
  return { status, lines, version: lines.length };
}

/** A bound log drawn the way a screen draws it: under a view's owner, with `reader` giving the lines. */
function node(params: {
  component: ViewComponentOf<'log'>;
  reader: LiveLinesReader;
  rows?: number;
  /** False draws it outside a view's frame, where nothing sets an owner. */
  framed?: boolean;
}) {
  const { component, reader, rows = 20, framed = true } = params;

  return createElement(
    ViewOwnerContext.Provider,
    { value: framed ? OWNER : undefined },
    createElement(
      LiveLinesProvider,
      { lines: { reader, rows } },
      createElement(LogView, { component }),
    ),
  );
}

const giving =
  (snapshot: LiveSnapshot): LiveLinesReader =>
  () =>
    snapshot;

const draw = (params: Parameters<typeof node>[0] & { columns?: number }) =>
  drawRows({ node: node(params), columns: params.columns ?? 80 });

describe('a log bound to a source, drawn from the lines a screen follows', () => {
  it('draws the lines it was given under its title, with no row of its own about them', () => {
    expect(
      draw({ component: boundLog(), reader: giving(snapshotOf('live', ['one', 'two'])) }),
    ).toEqual(['Output', 'one', 'two']);
    expect(draw({ component: boundLog(), reader: giving(snapshotOf('ended', ['done'])) })).toEqual([
      'Output',
      'done',
    ]);
  });

  it.each([
    ['idle', '(live log: c1)'],
    ['unavailable', '(live log: c1, not available: too many live logs)'],
    ['live', '(waiting for output)'],
    ['ended', '(no output)'],
    ['failed', '(source failed)'],
  ] as const)('says a %s source with no lines in words', (status, words) => {
    expect(draw({ component: boundLog(), reader: giving(snapshotOf(status)) })).toEqual([
      'Output',
      words,
    ]);
  });

  it('says why an unavailable source of entries is, which can also be entries it does not own', () => {
    const entries = boundLog({ source: { kind: 'node-entries', node: 'x1' } });

    expect(
      draw({ component: entries, reader: giving(snapshotOf('unavailable')), columns: 120 }),
    ).toEqual([
      'Output',
      '(live log: x1, not available: too many live logs, or entries it does not own)',
    ]);
  });

  it('keeps what a failed source gave and says it failed under it', () => {
    expect(
      draw({ component: boundLog(), reader: giving(snapshotOf('failed', ['partial'])) }),
    ).toEqual(['Output', 'partial', '(source failed)']);
  });

  it('draws the last lines up to the rows it has, with the older ones counted', () => {
    const lines = Array.from({ length: 50 }, (_, at) => `line ${at}`);
    const rows = draw({
      component: boundLog(),
      reader: giving(snapshotOf('live', lines)),
      rows: 5,
    });

    expect(rows).toEqual([
      'Output',
      '▸ 45 earlier lines',
      'line 45',
      'line 46',
      'line 47',
      'line 48',
      'line 49',
    ]);
  });

  it('keeps to its own tail when that is fewer than the rows', () => {
    const lines = ['a', 'b', 'c', 'd'];
    const reader: LiveLinesReader = (params) =>
      snapshotOf('live', lines.slice(-(params.tail ?? 4)));

    expect(draw({ component: boundLog({ tail: 2 }), reader, rows: 190 })).toEqual([
      'Output',
      'c',
      'd',
    ]);
  });

  it('reads the lines for the owner of the view and the tail it asks for, and no other', () => {
    const asked: LiveParams[] = [];
    const reader: LiveLinesReader = (params) => {
      asked.push(params);

      return snapshotOf('live');
    };

    draw({ component: boundLog({ tail: 7 }), reader });
    expect(asked).toEqual([{ source: { kind: 'node-output', node: 'c1' }, owner: OWNER, tail: 7 }]);
  });

  it('is drawn as the name of its node outside a view frame, which has no owner to read for', () => {
    const asked: LiveParams[] = [];
    const reader: LiveLinesReader = (params) => {
      asked.push(params);

      return snapshotOf('live', ['secret']);
    };

    expect(draw({ component: boundLog(), reader, framed: false })).toEqual([
      'Output',
      '(live log: c1)',
    ]);
    expect(asked).toEqual([]);
  });

  it('draws no style of its own for a colour a line carries, with colour on or off', () => {
    const lines = ['\u001b[31mred\u001b[0m text'];
    const component = boundLog({ ansi: 'sgr' });

    for (const noColor of [false, true]) {
      const raw = drawRaw({
        node: node({ component, reader: giving(snapshotOf('live', lines)) }),
        columns: 80,
        noColor,
      });

      expect(raw).toContain('red text');
      expect(raw).not.toContain('\u001b[31m');
    }
  });
});

describe.each([20, 30, 60, 120])('hostile lines of a bound log at %i columns', (columns) => {
  const hostile =
    'a\u001b]0;pwn\u0007b\u001b[2Jc\u202Ed\u200Be\u2066f\u0085g\u0000h\uD800i\u2028j\u001b]8;;https://evil.example\u0007k';
  const snapshots = {
    escapes: snapshotOf(
      'live',
      Array.from({ length: 30 }, () => hostile),
    ),
    'a 5 MB line': snapshotOf('live', ['x'.repeat(5_000_000)]),
    'an unbounded number of lines': snapshotOf(
      'live',
      Array.from({ length: 20_000 }, (_, at) => `${hostile}${at}`),
    ),
  };

  it.each([false, true])(
    'is escaped, fits the row and is bounded (noColor %s)',
    (noColor) => {
      const started = performance.now();

      for (const [name, snapshot] of Object.entries(snapshots)) {
        const params = { component: boundLog({ ansi: 'sgr' }), reader: giving(snapshot) };
        const raw = withoutOwnEscapes(drawRaw({ node: node(params), columns, noColor }));

        expect(strayControls(raw), name).toEqual([]);
        expect(raw.includes('\u2028') || /[\uD800-\uDFFF]/u.test(raw), name).toBe(false);
        expect(raw, name).not.toContain('https://evil.example');

        for (const row of draw({ ...params, columns })) {
          expect(visibleWidth(row), `${name}: ${row}`).toBeLessThanOrEqual(columns);
        }
      }

      // A ceiling for a drawing that runs away, not a speed test: a busy runner has taken over 5 s.
      expect(performance.now() - started).toBeLessThan(15_000);
    },
    30_000,
  );
});
