import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { textRoot, viewsWorld } from '../../testing/views-footer.fake.js';
import { VIEWS_REDRAW_MS } from '../../views/view-placer.constants.js';
import { COMMIT_ROWS_PER_TICK } from '../react-screen.constants.js';
import { drawViews } from '../draw-views.helper.js';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

/** A view of five rows (its name and four more), so six rows count with the blank one. */
const tall = (name: string) => textRoot([name, 'b', 'c', 'd', 'e'].join('\n'));

/** A screen with a hundred tall views live, all of them removed at once: their writing is owed. */
function hundredRemoved() {
  const world = viewsWorld();
  const keys = Array.from({ length: 100 }, (_unused, at) => `k${String(at).padStart(3, '0')}`);

  keys.forEach((key, at) => world.put({ root: tall(`v${String(at).padStart(3, '0')}`), key }));
  world.advance(VIEWS_REDRAW_MS);
  keys.forEach((key) => world.remove(key));

  return world;
}

const FOLDED = /^… (\d+) views not shown$/;

const foldedIn = (rows: readonly string[]) =>
  rows.flatMap((row) => {
    const count = FOLDED.exec(row.trim())?.[1];

    return count === undefined ? [] : [Number(count)];
  });

describe('the views written to the scrollback', () => {
  it('writes a removed view within one tick, not before', () => {
    const world = viewsWorld();

    world.put({ root: textRoot('gone soon') });
    world.advance(VIEWS_REDRAW_MS);
    world.remove();

    expect(world.footerText()).not.toContain('gone soon');
    expect(world.history()).toEqual([]);

    world.advance(VIEWS_REDRAW_MS);

    expect(world.history().filter((row) => row.includes('gone soon'))).toHaveLength(1);
  });

  it('writes a removal as the block it always was, so two screens agree on it', () => {
    const first = viewsWorld();
    const second = viewsWorld({ channel: first.feed });

    first.put({ root: textRoot('same') });
    first.advance(VIEWS_REDRAW_MS);
    second.advance(VIEWS_REDRAW_MS);
    first.remove();
    first.advance(VIEWS_REDRAW_MS);
    second.advance(VIEWS_REDRAW_MS);

    expect(first.history()).not.toEqual([]);
    expect(second.history()).toEqual(first.history());
    expect(first.history().join('\n')).not.toMatch(/views not shown/);
  });

  it('writes no more than a tick is given when a hundred views are removed in one tick', () => {
    const world = hundredRemoved();

    expect(world.history()).toEqual([]);

    world.advance(VIEWS_REDRAW_MS);

    const history = world.history();
    const written = history.filter((row) => /│ v\d{3}$/.test(row));
    const folded = foldedIn(history);

    expect(written.length).toBeGreaterThan(0);
    expect(written.length).toBeLessThan(100);
    // Five rows and a blank one for each block that was written.
    expect(written.length * 6).toBeLessThanOrEqual(COMMIT_ROWS_PER_TICK);
    expect(folded).toEqual([100 - written.length]);
    // The blocks that were written are the first ones, in order.
    expect(written.map((row) => row.slice(-4))).toEqual(
      written.map((_row, at) => `v${String(at).padStart(3, '0')}`),
    );

    // The rest was dropped, not kept for later.
    const rows = history.length;

    world.advance(VIEWS_REDRAW_MS * 5);

    expect(world.history()).toHaveLength(rows);
  });

  it('writes at most the rows of a tick and one folded line for twenty thousand put and remove cycles', () => {
    const draw = vi.fn(drawViews);
    const world = viewsWorld({ draw });

    for (let cycle = 0; cycle < 20_000; cycle += 1) {
      world.put({ root: textRoot(`flood ${String(cycle)}`), key: 'loop' });
      world.remove('loop');
    }

    expect(world.history()).toEqual([]);

    world.advance(VIEWS_REDRAW_MS);

    const history = world.history();
    const written = history.filter((row) => /│ flood \d+$/.test(row));

    // A block is two rows and a blank one here.
    expect(written.length * 3).toBeLessThanOrEqual(COMMIT_ROWS_PER_TICK);
    expect(history.length).toBeLessThanOrEqual(COMMIT_ROWS_PER_TICK + 2);
    expect(foldedIn(history)).toEqual([20_000 - written.length]);
    expect(draw.mock.calls.length).toBeLessThanOrEqual(written.length + 1);

    world.advance(VIEWS_REDRAW_MS * 5);

    expect(world.history()).toHaveLength(history.length);
  }, 120_000);

  it('writes what waited, then what is live, in order, when the run ends', () => {
    const world = viewsWorld();

    world.put({ root: textRoot('first'), key: 'one' });
    world.put({ root: textRoot('second'), key: 'two' });
    world.advance(VIEWS_REDRAW_MS);
    world.remove('one');

    expect(world.history()).toEqual([]);

    world.footer.commitLive();

    const history = world.history().join('\n');

    expect(history).toContain('first');
    expect(history).toContain('second');
    expect(history.indexOf('first')).toBeLessThan(history.indexOf('second'));
    expect(world.footerText()).not.toContain('second');
  });

  it('writes what waited when the chat is left, within the rows of a tick', () => {
    const world = hundredRemoved();

    world.footer.close();

    const history = world.history();
    const written = history.filter((row) => /│ v\d{3}$/.test(row));

    expect(written.length * 6).toBeLessThanOrEqual(COMMIT_ROWS_PER_TICK);
    expect(foldedIn(history)).toEqual([100 - written.length]);
  });
});
