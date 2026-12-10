import { afterEach, describe, expect, it, vi } from 'vitest';
import { visibleWidth } from '@earendil-works/pi-tui';
import { followWorld } from '../../follow/testing/follow-world.fake.js';
import { showing } from '../../follow/testing/follow-show.fake.js';
import { HOSTILE_VIEW_TEXTS, strayCharactersOf } from '../../testing/hostile-view-texts.fake.js';
import { until } from '../../testing/tree-feed.fake.js';
import { viewsFeed } from '../../testing/views-feed.fake.js';
import { textRoot } from '../../testing/views-footer.fake.js';
import { fakeViewsWatcher } from '../../testing/views-watcher.fake.js';
import { VIEWS_REDRAW_MS } from '../../views/view-placer.constants.js';
import { classicViewsWorld } from '../testing/classic-views.fake.js';
import { startPlainViews } from '../plain-views.helper.js';

/** What a screen showed of the hostile views: its text, and the rows it drew at each width it was asked. */
type Shown = { text: string; rowsAt: Map<number, string[]> };

const WIDTHS = [120, 80, 40, 20, 10, 5, 3];
const CTRL_C = '\u0003';

afterEach(() => {
  vi.useRealTimers();
});

/** The plain line chat: each view printed once, when the chat is left. */
async function onPlain(): Promise<Shown> {
  vi.useFakeTimers();

  const watcher = fakeViewsWatcher();
  const written: string[] = [];
  const views = startPlainViews({
    watch: watcher.watch,
    write: (text) => void written.push(text),
    lineOpen: () => false,
  });

  await vi.advanceTimersByTimeAsync(0);

  for (const [at, hostile] of HOSTILE_VIEW_TEXTS.entries()) {
    watcher.put({ root: textRoot(hostile), key: `k${String(at)}` });
  }

  views.close();

  return { text: written.join(''), rowsAt: new Map() };
}

/** The classic screen: the live footer drawn at each width, then what was written when the run ended. */
async function onClassic(): Promise<Shown> {
  vi.useFakeTimers();

  const world = await classicViewsWorld();

  for (const [at, hostile] of HOSTILE_VIEW_TEXTS.entries()) {
    world.put({ root: textRoot(hostile), key: `t${String(at)}` });
    world.put({
      root: textRoot(hostile),
      key: `s${String(at)}`,
      surface: 'status',
      owner: 'build',
    });
    world.put({
      root: textRoot(hostile),
      key: `n${String(at)}`,
      surface: 'notification',
      extra: { title: 'Done' },
    });
  }

  await world.advance(VIEWS_REDRAW_MS);

  const rowsAt = new Map<number, string[]>();

  for (const width of WIDTHS) rowsAt.set(width, world.lines(width));

  world.footer?.commitLive();

  for (const width of WIDTHS) rowsAt.set(width + 1000, world.lines(width));

  return { text: world.text(), rowsAt };
}

/** `follow`: the views anchored to the followed node, written when the user leaves. */
async function onFollow(): Promise<Shown> {
  const views = viewsFeed();
  const world = followWorld({ views });
  const shown = showing({ world, node: 'helper' });

  await shown.started();

  for (const [at, hostile] of HOSTILE_VIEW_TEXTS.entries()) {
    views.put({ key: `h${String(at)}`, content: hostile, extra: { anchor: { node: 'helper' } } });
  }

  await new Promise((resolve) => setTimeout(resolve, 3 * VIEWS_REDRAW_MS));
  await shown.type(CTRL_C);
  await shown.done;
  await until(() => shown.text() !== '');

  return { text: shown.text(), rowsAt: new Map([[80, shown.text().split('\n')]]) };
}

const SCREENS = [
  ['the plain line chat', onPlain],
  ['the classic screen', onClassic],
  ['follow', onFollow],
] as const;

/** A line a view's text must never start: the harness's own words, and the ones a user's prompt and the reply start with. */
const FORGED_START = /^(›|▎|⏺|✗ lost the views|⬡ harness)/u;

describe.each(SCREENS)('a hostile view on %s', (_name, show) => {
  it('puts no control or invisible character, no forged harness line and no row wider than the screen on it', async () => {
    const { text, rowsAt } = await show();
    // The line breaks are the screens' own; what is left must hold nothing a terminal acts on.
    const visible = text.replace(/[\n\r]/g, '');

    // The first hostile text, whose words survive what the protocol removes, was shown at all.
    expect(text).toContain('red');
    expect(strayCharactersOf(visible)).toEqual([]);

    for (const line of text.split('\n')) {
      expect(line, 'a line that a view could have forged').not.toMatch(FORGED_START);
    }

    for (const [at, rows] of rowsAt) {
      const width = at > 1000 ? at - 1000 : at;

      for (const row of rows) {
        expect(visibleWidth(row), `a row at ${String(width)} columns`).toBeLessThanOrEqual(width);
      }
    }
  });
});
