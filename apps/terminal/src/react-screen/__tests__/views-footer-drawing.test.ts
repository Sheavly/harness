import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetCapabilitiesCache, setCapabilities } from '@earendil-works/pi-tui';
import { sayOps, textRoot, viewsWorld } from '../../testing/views-footer.fake.js';
import { VIEWS_REDRAW_MS } from '../../views/view-placer.constants.js';
import { footerViewRows } from '../../views/view-placer.utils.js';
import { drawViews } from '../draw-views.helper.js';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  resetCapabilitiesCache();
});

const UNDRAWN = '⬡ build: view could not be drawn';

const failing = () =>
  vi.fn((): string[] => {
    throw new Error('the draw failed');
  });

/** The key of the one view a draw was asked for. */
const keyOf = (call: Parameters<typeof drawViews>[0]) => call.views.map(({ key }) => key).join();

describe('a view that cannot be drawn', () => {
  it('is one fixed row in the footer, and nothing throws', () => {
    const onDrawFailure = vi.fn();
    const world = viewsWorld({ draw: failing(), onDrawFailure });

    expect(() => {
      world.put({ root: textRoot('anything') });
      world.advance(VIEWS_REDRAW_MS);
    }).not.toThrow();

    const rows = world.footerText().split('\n');

    expect(rows.filter((row) => row.includes(UNDRAWN))).toHaveLength(1);
    expect(world.footerText()).not.toContain('anything');
    world.footerText();
    // Told once, not at every frame.
    expect(onDrawFailure).toHaveBeenCalledTimes(1);
  });

  it('is the same row in the scrollback when it is removed, when the run ends and when the chat is left', () => {
    const world = viewsWorld({ draw: failing() });

    world.put({ root: textRoot('one'), key: 'removed' });
    world.put({ root: textRoot('two'), key: 'live' });
    world.advance(VIEWS_REDRAW_MS);

    expect(() => {
      world.remove('removed');
      world.advance(VIEWS_REDRAW_MS);
    }).not.toThrow();
    expect(world.history().filter((row) => row.includes(UNDRAWN))).toHaveLength(1);

    expect(() => world.footer.commitLive()).not.toThrow();
    expect(world.history().filter((row) => row.includes(UNDRAWN))).toHaveLength(2);

    world.put({ root: textRoot('three'), key: 'last' });

    expect(() => world.footer.close()).not.toThrow();
    expect(world.history().filter((row) => row.includes(UNDRAWN))).toHaveLength(3);
    expect(world.feed.listening()).toBe(0);
  });

  it('is drawn on the timer without an error when a view goes quiet', () => {
    const world = viewsWorld({ draw: failing() });

    world.put({ root: textRoot('quiet') });

    expect(() => world.advance(60_000)).not.toThrow();
    expect(world.history().filter((row) => row.includes(UNDRAWN))).toHaveLength(1);
  });

  it('draws the views that can be drawn beside one that cannot', () => {
    const real = drawViews;
    const world = viewsWorld({
      draw: (params) => {
        if (keyOf(params) === 'bad') throw new Error('the draw failed');

        return real(params);
      },
    });

    world.put({ root: textRoot('fine'), key: 'good' });
    world.put({ root: textRoot('broken'), key: 'bad' });
    world.advance(VIEWS_REDRAW_MS);

    expect(world.footerText()).toContain('fine');
    expect(world.footerText()).toContain(UNDRAWN);
  });
});

describe('the rows drawn for the footer', () => {
  /** Two hundred live views on a screen that gives the views three rows. */
  function crowded() {
    const draw = vi.fn(drawViews);
    const world = viewsWorld({ draw, rows: 9 });

    for (let at = 0; at < 200; at += 1) {
      world.put({ root: textRoot(`view ${String(at)}`), key: `k${String(at).padStart(3, '0')}` });
    }

    world.advance(VIEWS_REDRAW_MS);
    draw.mockClear();

    return { world, draw };
  }

  it('draws only the views that fit the rows, and says how many are left out', () => {
    const { world, draw } = crowded();

    expect(footerViewRows(9)).toBe(3);

    const text = world.footerText();

    expect(draw.mock.calls.map(([params]) => keyOf(params))).toEqual(['k000', 'k001']);
    expect(text).toContain('view 0');
    expect(text).toMatch(/more rows and 198 more views/);
  });

  it('draws a view again only when it changed, and a view that is not shown not at all', () => {
    const { world, draw } = crowded();

    world.footerText();
    world.footerText();

    expect(draw).toHaveBeenCalledTimes(2);

    // A view that is shown changes: it alone is drawn again.
    world.patch({ ops: sayOps('changed'), rev: 2, key: 'k000' });
    world.advance(VIEWS_REDRAW_MS);
    draw.mockClear();

    expect(world.footerText()).toContain('changed');
    expect(draw.mock.calls.map(([params]) => keyOf(params))).toEqual(['k000']);

    // One that is not shown changes: nothing is drawn.
    world.patch({ ops: sayOps('hidden'), rev: 2, key: 'k150' });
    world.advance(VIEWS_REDRAW_MS);
    draw.mockClear();
    world.footerText();

    expect(draw).not.toHaveBeenCalled();
  });
});

describe('the rows the footer holds', () => {
  const lines = Array.from({ length: 30 }, (_unused, at) => ({
    type: 'text',
    id: `l${String(at)}`,
    content: `line-${String(at)}`,
  }));

  it('never exceed what the screen gives the views, and keep the row that says what is left out', () => {
    const world = viewsWorld();

    world.put({ root: { type: 'stack', id: 'root', children: lines } });
    world.advance(VIEWS_REDRAW_MS);
    // Held at the most on a tall screen, then asked for on ever shorter ones.
    world.footer.rows({ columns: 80, rows: 60 });

    for (let rows = 12; rows >= 3; rows -= 1) {
      const held = world.footer.rows({ columns: 80, rows });

      expect(held.length, `rows ${String(rows)}`).toBeLessThanOrEqual(footerViewRows(rows));
      expect(
        held.some((row) => row.includes('more rows')),
        `rows ${String(rows)}`,
      ).toBe(true);
    }
  });
});

describe('fitting the footer to a width', () => {
  it('opens a runtime only when told, never while the rows are asked for', () => {
    const world = viewsWorld({ columns: 100 });

    world.put({ root: textRoot('held') });
    world.advance(VIEWS_REDRAW_MS);
    world.footer.rows({ columns: 40, rows: 24 });
    world.footer.rows({ columns: 40, rows: 24 });

    expect(world.feed.listening()).toBe(1);

    world.footer.fit({ columns: 40 });

    expect(world.feed.listening()).toBe(2);
  });

  it('is done by the view before it builds the frame it draws', () => {
    const world = viewsWorld();
    const calls: string[] = [];

    world.view.setViews({
      fit: ({ columns }) => calls.push(`fit ${String(columns)}`),
      status: () => ({ flash: [], status: [] }),
      rows: () => {
        calls.push('rows');

        return [];
      },
    });
    world.view.stop();

    expect(calls.slice(0, 2)).toEqual(['fit 80', 'rows']);
  });
});

const ESC = String.fromCharCode(27);
const BEL = String.fromCharCode(7);

/** An SGR sequence (its numbers in group 1) or an OSC 8 link sequence (its target in group 2). */
const SEQUENCES = new RegExp(
  `${ESC}\\[([\\d;]*)m|${ESC}\\]8;[^;]*;([^${BEL}${ESC}]*)(?:${BEL}|${ESC}\\\\)`,
  'g',
);

/** The styles still open at the end of a row of terminal text: SGR attributes and an OSC 8 link. */
function openAtEnd(row: string): string[] {
  const open = new Set<string>();
  const group = (code: number) => {
    if (code === 1 || code === 2) return 'weight';
    if (code === 4) return 'underline';
    if ((code >= 30 && code <= 38) || (code >= 90 && code <= 97)) return 'foreground';
    if ((code >= 40 && code <= 48) || (code >= 100 && code <= 107)) return 'background';

    return `code ${String(code)}`;
  };
  const closes = new Map([
    [22, 'weight'],
    [24, 'underline'],
    [39, 'foreground'],
    [49, 'background'],
  ]);

  for (const match of row.matchAll(SEQUENCES)) {
    if (match[2] !== undefined) {
      if (match[2] === '') open.delete('link');
      else open.add('link');

      continue;
    }

    const codes = match[1] === '' ? [0] : (match[1] ?? '').split(';').map(Number);

    // An extended colour (38;2;r;g;b) is one attribute: its numbers are not codes.
    const first = codes[0] ?? 0;

    if (first === 0) open.clear();
    else if (closes.has(first)) open.delete(closes.get(first) ?? '');
    else open.add(group(first));
  }

  return [...open];
}

describe('styles that span the rows of a view', () => {
  const long = 'word '.repeat(30).trim();
  const root = {
    type: 'stack',
    id: 'root',
    children: [
      {
        type: 'text',
        id: 'a',
        tone: 'danger',
        content: [
          { text: long, tone: 'danger', strong: true },
          {
            text: ' link',
            href: { url: 'https://example.com/a/very/long/path/that/wraps/over/rows' },
          },
          { text: ` ${long}`, tone: 'success' },
        ],
      },
      { type: 'text', id: 'b', tone: 'warning', content: long },
    ],
  };

  it('finds an open style, so the checks below can fail', () => {
    expect(openAtEnd('\u001b[31mred')).toEqual(['foreground']);
    expect(openAtEnd('\u001b[1m\u001b[31mred\u001b[39m\u001b[22m')).toEqual([]);
    expect(openAtEnd('\u001b]8;;https://example.com\u001b\\link')).toEqual(['link']);
    expect(openAtEnd('\u001b]8;;https://example.com\u001b\\link\u001b]8;;\u001b\\')).toEqual([]);
  });

  it.each([20, 80])(
    'leaves no row of the footer or of a written block with a style open at %i columns',
    (columns) => {
      setCapabilities({ images: null, trueColor: true, hyperlinks: true });

      const world = viewsWorld({ columns });

      world.put({ root });
      world.advance(VIEWS_REDRAW_MS);

      const footer = world.footer.rows({ columns, rows: 300 });

      expect(footer.length).toBeGreaterThan(4);
      expect(footer.some((row) => row.includes('\u001b]8;;https'))).toBe(true);
      for (const row of footer) expect(openAtEnd(row), JSON.stringify(row)).toEqual([]);

      world.footer.commitLive();

      const written = world.historyRaw();

      expect(written.length).toBeGreaterThan(4);
      for (const row of written) expect(openAtEnd(row), JSON.stringify(row)).toEqual([]);
    },
  );
});
