import { describe, expect, it } from 'vitest';
import { visibleWidth } from '@earendil-works/pi-tui';
import { MIN_VIEW_TEXT_CELLS } from '../../views/status-views.constants.js';
import { VIEWS_REDRAW_MS } from '../../views/view-placer.constants.js';
import {
  statusLineOf as row,
  textRoot,
  useFakeViewTimers,
  viewsWorld,
} from '../../testing/views-footer.fake.js';

useFakeViewTimers();

const WORKING = { state: 'working', modelEffort: 'medium' } as const;

/** A world whose turn runs and that holds the notification `⬡ ci: Build done — all green`. */
function workingWorldWithFlash(columns: number) {
  const world = viewsWorld({ columns, status: WORKING });

  world.put({
    root: textRoot('all green'),
    surface: 'notification',
    owner: 'ci',
    key: 'done',
    extra: { title: 'Build done' },
  });
  world.advance(VIEWS_REDRAW_MS);

  return world;
}

/** The line of a world with no views at all, in the same state and width. */
function bareLine(columns: number) {
  return row(viewsWorld({ columns, status: WORKING }), columns);
}

/** The cells of the line at `columns`, with the seconds the turn has run made one digit. */
const steady = (line: string) => line.replace(/\b\d+s\b/, '0s');

describe('a view that does not fit the room the harness leaves', () => {
  it('shows a flash of 28 cells cut to the room during a running turn, owner and count whole', () => {
    const world = workingWorldWithFlash(100);
    const line = row(world, 100);

    expect(steady(bareLine(100))).toBe(
      '⠋ working · 0s · Ctrl+C to stop · Fast · context ? · mode: ask · medium',
    );
    expect(steady(line)).toBe(
      '⠋ working · 0s · Ctrl+C to stop · Fast · context ? · mode: ask · medium · ⬡ ci: Build done — all gr…',
    );
    expect(visibleWidth(line)).toBeLessThanOrEqual(100);
  });

  it('adds no marker at a width where the line is cut and no view shows', () => {
    const world = workingWorldWithFlash(60);

    expect(steady(row(world, 60))).toBe(steady(bareLine(60)));
  });

  it('keeps the count of the others whole when it cuts the flash', () => {
    const world = workingWorldWithFlash(100);

    world.put({
      root: textRoot('later words '.repeat(8)),
      surface: 'notification',
      owner: 'ci',
      key: 'two',
      extra: { title: 'Second finished with a long title' },
    });
    world.advance(VIEWS_REDRAW_MS);

    expect(row(world, 100)).toMatch(/⬡ ci: .+… \+1$/);
  });

  it('shows a status view cut with an ellipsis, or none when the owner and the least text do not fit', () => {
    const world = viewsWorld({ columns: 200 });
    const head = '⬡ build: ';
    let shown = 0;

    world.put({ root: textRoot('compiling a great many things'), surface: 'status' });
    world.advance(VIEWS_REDRAW_MS);

    for (let columns = 1; columns <= 200; columns += 1) {
      const line = row(world, columns);
      const at = line.indexOf('⬡');

      if (at < 0) continue;

      shown += 1;

      const view = line.slice(at);

      expect(view.startsWith(head)).toBe(true);
      expect(visibleWidth(view)).toBeGreaterThanOrEqual(visibleWidth(head) + MIN_VIEW_TEXT_CELLS);
      expect(visibleWidth(line)).toBeLessThanOrEqual(columns);

      if (view !== `${head}compiling a great many things`) expect(view.endsWith('…')).toBe(true);
    }

    expect(shown).toBeGreaterThan(0);
  });

  it('draws the line of a world without views, marker included, wherever no view shows', () => {
    const world = workingWorldWithFlash(200);
    let absent = 0;

    for (let columns = 1; columns <= 200; columns += 1) {
      const line = row(world, columns);

      if (line.includes('⬡')) continue;

      absent += 1;
      expect(steady(line), `columns ${String(columns)}`).toBe(steady(bareLine(columns)));
    }

    expect(absent).toBeGreaterThan(0);
  });

  it('never cuts a wide or emoji text past the room, at any width', () => {
    const world = viewsWorld({ columns: 200 });

    world.put({
      root: textRoot('日本語のテキスト😀😀😀😀 日本語'),
      surface: 'status',
      owner: 'zeta',
    });
    world.advance(VIEWS_REDRAW_MS);

    for (let columns = 1; columns <= 200; columns += 1) {
      const line = row(world, columns);
      const bare = row(viewsWorld({ columns }), columns);

      expect(visibleWidth(line), `columns ${String(columns)}`).toBeLessThanOrEqual(
        line.includes('⬡') ? columns : Math.max(columns, visibleWidth(bare)),
      );

      if (line.includes('⬡')) expect(line).toContain('⬡ zeta: ');
    }
  });
});
