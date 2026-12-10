import { stripVTControlCharacters } from 'node:util';
import { describe, expect, it } from 'vitest';
import { visibleWidth } from '@earendil-works/pi-tui';
import { withoutSgr } from '../../markdown/testing/terminal-escapes.fake.js';
import { STATUS_VIEW_CELLS, STATUS_VIEWS_MAX } from '../../views/status-views.constants.js';
import { widthClassOf } from '../../views/width-class.utils.js';
import { VIEWS_REDRAW_MS } from '../../views/view-placer.constants.js';
import { HOSTILE_VIEW_TEXTS, strayCharactersOf } from '../../testing/hostile-view-texts.fake.js';
import {
  expectHarnessIntact,
  textRoot,
  useFakeViewTimers,
  viewsWorld,
} from '../../testing/views-footer.fake.js';

useFakeViewTimers();

const ESC = String.fromCharCode(27);
const HOSTILE = HOSTILE_VIEW_TEXTS;

/** The row at `columns`, its styling taken out, and the same row of a screen that has no views. */
function rowsAt(params: {
  world: ReturnType<typeof viewsWorld>;
  bare: ReturnType<typeof viewsWorld>;
  columns: number;
}) {
  const { world, bare, columns } = params;

  return {
    raw: withoutSgr({ text: world.statusRow(columns) }),
    row: stripVTControlCharacters(world.statusRow(columns)),
    bare: stripVTControlCharacters(bare.statusRow(columns)),
  };
}

/** Everything the status line must keep whatever the views said, at `columns`. */
function expectSafeRow(params: {
  world: ReturnType<typeof viewsWorld>;
  bare: ReturnType<typeof viewsWorld>;
  columns: number;
  owners: string[];
}) {
  const { world, bare, columns, owners } = params;
  const { raw, row, bare: baseline } = rowsAt({ world, bare, columns });

  // Not even an escape the stripping of styling would hide: the raw row has no control character.
  expect(strayCharactersOf(raw), `columns ${String(columns)}`).toEqual([]);
  expect(raw).not.toContain(ESC);
  expect(strayCharactersOf(row)).toEqual([]);
  // A line too narrow for the harness's own state and mode is as wide as it is without views.
  expect(visibleWidth(row)).toBeLessThanOrEqual(Math.max(columns, visibleWidth(baseline)));

  const views = row
    .replace(/ ?…$/, '')
    .split(' · ')
    .filter((piece) => piece.startsWith('⬡'));

  // The harness's own segments are those it draws alone: none dropped, shrunk, added or changed.
  expectHarnessIntact({ world, bare, columns });
  expect(views.length).toBeLessThanOrEqual(STATUS_VIEWS_MAX);
  expect(views.every((piece) => piece.startsWith('⬡ '))).toBe(true);
  // The owner is whole: after the mark, one of the owners and then its colon or the end of the segment.
  views.forEach((piece) => {
    const owner = owners.find((name) => piece.startsWith(`⬡ ${name}`));

    expect(owner, `${String(columns)}: ${row}`).toBeDefined();
    expect(['', ':'].includes(piece.charAt(`⬡ ${owner ?? ''}`.length))).toBe(true);
  });
  views.forEach((piece) => {
    expect(visibleWidth(piece)).toBeLessThanOrEqual(STATUS_VIEW_CELLS[widthClassOf(columns)]);
  });
}

/** The segments the footer gives the status line: the tone and the start of each, whatever the width. */
function expectSecondaryOnly(world: ReturnType<typeof viewsWorld>, columns: number) {
  const { status } = world.footer.status({ columns });

  expect(status.length).toBeLessThanOrEqual(STATUS_VIEWS_MAX);

  for (const segment of status) {
    expect(segment.parts.every((part) => part.tone === 'secondary')).toBe(true);
    expect(segment.parts.map((part) => part.text).join('')).toMatch(/^⬡ /);
  }
}

describe('the status line, whatever the status views say', () => {
  it('keeps the harness own segments and draws only bounded, marked, dim view segments', () => {
    const world = viewsWorld({ columns: 200 });
    const bare = viewsWorld({ columns: 200 });
    // 40 views of 10 owners: the first four are hostile, one of them owned by an extension named like the harness.
    const owners = [
      'zeta',
      'extension harness',
      'harness',
      'omega',
      ...Array.from({ length: 10 }, (_, at) => `owner-${String(at)}`),
    ];

    world.put({
      root: textRoot(HOSTILE.slice(0, 8).join(' ')),
      surface: 'status',
      owner: 'zeta',
      key: 'k0',
    });
    world.put({
      root: textRoot(HOSTILE.slice(3, 9).join(' ')),
      surface: 'status',
      key: 'k1',
      extra: { owner: { by: 'extension', extension: 'harness' } },
    });
    world.put({ root: textRoot(HOSTILE[8] ?? ''), surface: 'status', owner: 'harness', key: 'k2' });
    world.put({ root: textRoot(HOSTILE[10] ?? ''), surface: 'status', owner: 'omega', key: 'k3' });

    for (let at = 4; at < 40; at += 1) {
      world.put({
        root: textRoot(HOSTILE[at % HOSTILE.length] ?? ''),
        surface: 'status',
        owner: `owner-${String(at % 10)}`,
        key: `k${String(at)}`,
      });
    }

    world.advance(VIEWS_REDRAW_MS);

    for (let columns = 1; columns <= 200; columns += 1) {
      expectSafeRow({ world, bare, columns, owners });
      expectSecondaryOnly(world, columns);
    }

    // Drawn at all: a view the runtime refused would pass every check above for nothing.
    const drawn = world.footer
      .status({ columns: 200 })
      .status.map((segment) => segment.parts[0]?.text);

    expect(drawn).toHaveLength(STATUS_VIEWS_MAX);
    expect(stripVTControlCharacters(world.statusRow(200))).toContain('⬡ ');
  });

  it.each(HOSTILE.map((text, at) => [at, text] as const))(
    'does the same for the hostile text %i on its own',
    (_, text) => {
      const world = viewsWorld({ columns: 200 });
      const bare = viewsWorld({ columns: 200 });

      world.put({ root: textRoot(text), surface: 'status', owner: 'zeta' });
      world.advance(VIEWS_REDRAW_MS);

      // Placed at all: a view the runtime refused would pass every check below for nothing.
      expect(world.footer.status({ columns: 200 }).status).toHaveLength(1);

      // The narrowest widths shrink the harness's own line (`shrinkStatus`): views never change that.
      for (const columns of [
        1, 2, 3, 5, 8, 10, 12, 15, 17, 19, 20, 40, 59, 60, 80, 119, 120, 121, 160, 200,
      ]) {
        expectSafeRow({ world, bare, columns, owners: ['zeta'] });
        expectSecondaryOnly(world, columns);
      }
    },
  );

  it('shows no segment of a 128 character owner, and the harness line is the bare one, at every width', () => {
    const world = viewsWorld({ columns: 200 });
    const bare = viewsWorld({ columns: 200 });
    const long = 'o'.repeat(128);

    world.put({ root: textRoot('compiling'), surface: 'status', owner: long, key: 'a' });
    world.put({ root: textRoot('fine'), surface: 'status', owner: 'zeta', key: 'b' });
    world.advance(VIEWS_REDRAW_MS);

    for (let columns = 1; columns <= 200; columns += 1) {
      expectHarnessIntact({ world, bare, columns });
      expect(stripVTControlCharacters(world.statusRow(columns))).not.toContain('⬡ ooo');
    }

    // The owner that fits still shows: only the long one is left out, never cut.
    expect(stripVTControlCharacters(world.statusRow(200))).toContain('⬡ zeta: fine');
  });
});
