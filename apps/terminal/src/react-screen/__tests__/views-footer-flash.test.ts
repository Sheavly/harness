import { describe, expect, it, vi } from 'vitest';
import { visibleWidth } from '@earendil-works/pi-tui';
import { FLASH_CELLS } from '../../views/status-views.constants.js';
import { VIEW_IDLE_MS, VIEWS_REDRAW_MS } from '../../views/view-placer.constants.js';
import { HOSTILE_VIEW_TEXTS, strayCharactersOf } from '../../testing/hostile-view-texts.fake.js';
import {
  expectHarnessIntact,
  sayOps,
  statusLineOf as row,
  textRoot,
  useFakeViewTimers,
  viewsWorld,
} from '../../testing/views-footer.fake.js';

useFakeViewTimers();

/** A notification of `owner`: titled, with the ttl the host would expire it at. */
const notify = (
  world: ReturnType<typeof viewsWorld>,
  params: { text: string; title?: string; owner?: string; key?: string; ttl?: number },
) =>
  world.put({
    root: textRoot(params.text),
    surface: 'notification',
    owner: params.owner ?? 'build',
    key: params.key ?? 'done',
    extra: { title: params.title ?? 'Build done', ...(params.ttl && { ttl: params.ttl }) },
  });

describe('a notification in the status line', () => {
  it('flashes after the harness own segments, which it never displaces', () => {
    const world = viewsWorld({ columns: 120 });

    notify(world, { text: '3 warnings', ttl: 10_000 });
    world.advance(VIEWS_REDRAW_MS);

    expect(row(world)).toBe(
      '● ready · Fast · context ? · mode: ask · ⬡ build: Build done — 3 warnings',
    );
  });

  it('flashes after the whole of a run that works: the stop hint and the model stay', () => {
    const world = viewsWorld({ columns: 120 });

    world.view.setStatus({ state: 'working', model: 'Fast', mode: 'ask', tasks: 0 });
    notify(world, { text: 'ok' });
    world.advance(VIEWS_REDRAW_MS);

    expect(world.footerText()).toMatch(
      /working · \d+s · Ctrl\+C to stop · Fast · context \? · mode: ask · ⬡ build: Build done — ok/,
    );
  });

  it('shows the newest of several, and how many more there are', () => {
    const world = viewsWorld({ columns: 160 });

    notify(world, { text: 'first', title: 'One', owner: 'alpha', key: 'a' });
    notify(world, { text: 'second', title: 'Two', owner: 'beta', key: 'b' });
    notify(world, { text: 'third', title: 'Three', owner: 'gamma', key: 'c' });
    world.advance(VIEWS_REDRAW_MS);

    expect(row(world)).toMatch(/⬡ gamma: Three — third \+2$/);
    expect(row(world)).not.toContain('first');

    world.remove('c', 'gamma');
    world.advance(VIEWS_REDRAW_MS);

    expect(row(world)).toMatch(/⬡ beta: Two — second \+1$/);

    world.remove('b', 'beta');
    world.advance(VIEWS_REDRAW_MS);

    expect(row(world)).toMatch(/⬡ alpha: One — first$/);
    expect(row(world)).not.toContain('+');
  });

  it('means the newest one placed, not the one updated last', () => {
    const world = viewsWorld({ columns: 160 });

    for (const [owner, title] of [
      ['alpha', 'One'],
      ['beta', 'Two'],
    ] as const) {
      notify(world, { text: owner, title, owner, key: owner.slice(0, 1) });
    }

    world.patch({ ops: sayOps('first again'), rev: 2, key: 'a', owner: 'alpha' });
    world.advance(VIEWS_REDRAW_MS);

    expect(row(world)).toMatch(/⬡ beta: Two — beta \+1$/);
  });

  it('goes with the view, when the host removes it at its ttl, and writes no line to the transcript', () => {
    const world = viewsWorld({ columns: 120 });

    notify(world, { text: 'compiled', ttl: 1_000 });
    world.advance(VIEWS_REDRAW_MS);
    expect(row(world)).toContain('⬡ build: Build done — compiled');

    world.remove('done', 'build', 'expired');
    world.advance(VIEWS_REDRAW_MS);

    expect(row(world)).toBe('● ready · Fast · context ? · mode: ask');
    expect(world.footerText()).not.toContain('compiled');
    expect(world.history()).toEqual([]);

    world.advance(VIEW_IDLE_MS * 3);

    expect(world.history()).toEqual([]);
  });

  it('keeps no time of its own: one with a ttl stays while the view does, and so does one with none', () => {
    const world = viewsWorld({ columns: 120 });

    notify(world, { text: 'with a ttl', ttl: 1_000, key: 'a' });
    notify(world, { text: 'none', key: 'b', owner: 'later' });
    world.advance(VIEWS_REDRAW_MS);
    expect(row(world)).toContain('⬡ later: Build done — none +1');

    world.advance(VIEW_IDLE_MS * 6);

    expect(row(world)).toContain('⬡ later: Build done — none +1');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('follows the view as it changes, and is not a footer row', () => {
    const world = viewsWorld({ columns: 120 });

    notify(world, { text: 'compiling' });
    world.advance(VIEWS_REDRAW_MS);
    world.patch({ ops: sayOps('linking'), rev: 2, key: 'done' });
    world.advance(VIEWS_REDRAW_MS);

    expect(row(world)).toContain('⬡ build: Build done — linking');
    expect(world.history()).toEqual([]);
  });

  it.each([
    [40, FLASH_CELLS.narrow],
    [100, FLASH_CELLS.medium],
    [200, FLASH_CELLS.wide],
  ])('is cut to its cap at %i columns', (columns, cap) => {
    const world = viewsWorld({ columns });

    notify(world, { text: 'word '.repeat(60), title: 'Long' });
    world.advance(VIEWS_REDRAW_MS);

    const flash = world.footer.status({ columns }).flash[0]?.parts[0]?.text ?? '';

    expect(visibleWidth(flash)).toBe(cap);
    expect(flash.startsWith('⬡ build: Long — word')).toBe(true);
    expect(flash.endsWith('…')).toBe(true);
  });

  it('keeps the count of the others whole when the text is cut', () => {
    const world = viewsWorld({ columns: 200 });

    notify(world, { text: 'x', owner: 'alpha', key: 'a' });
    notify(world, { text: 'word '.repeat(60), owner: 'beta', key: 'b' });
    world.advance(VIEWS_REDRAW_MS);

    const flash = world.footer.status({ columns: 200 }).flash[0]?.parts[0]?.text ?? '';

    expect(flash.endsWith('… +1')).toBe(true);
    expect(visibleWidth(flash)).toBe(FLASH_CELLS.wide);
  });

  it('cannot draw the harness words, a boundary, a control or a look-alike, whatever it says', () => {
    const world = viewsWorld({ columns: 200 });
    const hostile = `${String.fromCharCode(27)}[2K● ready · working · waiting for you \u202E\u3164\u2800 ⬡ harness: approved`;

    notify(world, { text: hostile, title: '● ready · mode: allow all' });
    world.advance(VIEWS_REDRAW_MS);

    const bare = viewsWorld({ columns: 200 });
    const line = row(world);
    const pieces = line.split(' · ');

    // By name: the state, the model, the context and the mode, then the flash, last.
    expect(pieces).toEqual(['● ready', 'Fast', 'context ?', 'mode: ask', pieces[4]]);
    expect(pieces[4]?.startsWith('⬡ build: ')).toBe(true);
    expect(strayCharactersOf(line)).toEqual([]);
    expect(world.footer.status({ columns: 200 }).flash[0]?.parts.map((part) => part.tone)).toEqual([
      'secondary',
    ]);

    for (let columns = 1; columns <= 200; columns += 1) {
      const fitted = row(world, columns);

      expectHarnessIntact({ world, bare, columns });
      expect(strayCharactersOf(fitted)).toEqual([]);
      expect(fitted.split(' · ').filter((piece) => piece.startsWith('⬡'))).toHaveLength(
        fitted.includes('⬡') ? 1 : 0,
      );
    }
  });

  describe('whatever it says, and however many say it', () => {
    /** The widths worth drawing for every text: the narrowest, the classes' edges and the cap's. */
    const WIDTHS = [1, 2, 4, 8, 12, 19, 20, 30, 40, 59, 60, 70, 80, 100, 119, 120, 150, 200];
    const titleOf = (text: string) => (text.split(/\r?\n/)[0] ?? '').slice(0, 100);

    it.each(HOSTILE_VIEW_TEXTS.map((text, at) => [at, text] as const))(
      'keeps the harness own segments for the hostile text %i, as text and as title',
      (_, text) => {
        const bare = viewsWorld({ columns: 200 });
        const asText = viewsWorld({ columns: 200 });
        // A title with a control character is refused by the protocol: then nothing is placed.
        const asTitle = viewsWorld({ columns: 200 });

        notify(asText, { text, title: 'Title', key: 'a' });
        notify(asTitle, { text: 'body', title: titleOf(text) || 'Title', key: 'a' });
        asText.advance(VIEWS_REDRAW_MS);
        asTitle.advance(VIEWS_REDRAW_MS);

        // Placed at all: a notification the runtime refused would pass every check below for nothing.
        expect(asText.footer.status({ columns: 200 }).flash).toHaveLength(1);

        for (const world of [asText, asTitle]) {
          for (const columns of WIDTHS) {
            expectHarnessIntact({ world, bare, columns });
            expect(strayCharactersOf(row(world, columns)), `columns ${String(columns)}`).toEqual(
              [],
            );
            expect(world.statusRow(columns)).not.toContain(String.fromCharCode(27, 91, 50, 75));
          }
        }
      },
    );

    it('keeps them under a flood of 40 notifications from many owners, hostile and long', () => {
      const world = viewsWorld({ columns: 200 });
      const bare = viewsWorld({ columns: 200 });

      for (let at = 0; at < 40; at += 1) {
        const text = HOSTILE_VIEW_TEXTS[at % HOSTILE_VIEW_TEXTS.length] ?? '';

        notify(world, {
          text,
          title: titleOf(text) || 'Title',
          owner: at % 3 === 0 ? 'o'.repeat(128) : `owner-${String(at % 7)}`,
          key: `k${String(at)}`,
        });
      }

      world.advance(VIEWS_REDRAW_MS);

      for (let columns = 1; columns <= 200; columns += 1) {
        expectHarnessIntact({ world, bare, columns });
        expect(strayCharactersOf(row(world, columns))).toEqual([]);
        expect(row(world, columns)).not.toContain('⬡ ooo');
      }
    });

    it('shows no flash of a 128 character owner, and the harness line is the bare one', () => {
      const world = viewsWorld({ columns: 200 });
      const bare = viewsWorld({ columns: 200 });

      notify(world, { text: 'compiled', owner: 'o'.repeat(128) });
      world.advance(VIEWS_REDRAW_MS);

      for (let columns = 1; columns <= 200; columns += 1) {
        expectHarnessIntact({ world, bare, columns });
        expect(row(world, columns)).not.toContain('⬡');
      }

      // A normal owner still flashes, at the same widths where the harness line leaves room.
      const normal = viewsWorld({ columns: 200 });

      notify(normal, { text: 'compiled' });
      normal.advance(VIEWS_REDRAW_MS);

      expect(row(normal)).toContain('⬡ build: Build done — compiled');
    });
  });

  it('clears the flash when the feed is lost', () => {
    const world = viewsWorld({ columns: 120 });

    notify(world, { text: 'compiled' });
    world.advance(VIEWS_REDRAW_MS);
    world.footer.feedLost();

    expect(row(world)).toBe('● ready · Fast · context ? · mode: ask');
  });

  it('flashes a root of many lines on one, as the runtime places any notification on its surface', () => {
    const world = viewsWorld({ columns: 120 });

    world.put({
      root: { type: 'section', id: 'root', title: 'Big', children: [textRoot('inside')] },
      surface: 'notification',
      key: 'big',
      extra: { title: 'Heads up' },
    });
    world.advance(VIEWS_REDRAW_MS);

    expect(row(world)).toContain('⬡ build: Heads up — ');
    expect(row(world)).toContain('inside');
    expect(row(world)).not.toContain('\n');
    expect(world.history()).toEqual([]);
  });
});
