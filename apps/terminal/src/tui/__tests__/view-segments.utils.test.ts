import { describe, expect, it } from 'vitest';
import { visibleWidth } from '@earendil-works/pi-tui';
import { cutLine, terminalLine } from '../../views/safe-lines.utils.js';
import { MIN_VIEW_TEXT_CELLS, STATUS_VIEWS_MAX } from '../../views/status-views.constants.js';
import { STATUS_PRIORITY } from '../status.constants.js';
import { fitStatus, statusSegments } from '../status-segments.utils.js';
import type { StatusInfo, StatusSegment, ViewSegmentText } from '../tui.types.js';
import { flashSegments, statusViewSegments } from '../view-segments.utils.js';

const info: StatusInfo = {
  state: 'ready',
  model: 'Astra',
  mode: 'ask',
  tasks: 0,
  workingBranch: 'main',
};

const textOf = (segment: StatusSegment) => segment.parts.map((part) => part.text).join('');

/** A view's text, `head` (the attribution) and `body`, which `cut` shortens the way the views do. */
const viewText = (head: string, body: string): ViewSegmentText => ({
  text: terminalLine(`${head}${body}`),
  cut: (cells) => {
    const room = cells - visibleWidth(head);

    if (room < MIN_VIEW_TEXT_CELLS && visibleWidth(body) > room) return undefined;

    return cutLine({ text: `${head}${body}`, columns: cells });
  },
});

const lineOf = (fitted: { segments: StatusSegment[]; marker: string }) =>
  `${fitted.segments.map(textOf).join(' · ')}${fitted.marker}`;

describe('statusViewSegments', () => {
  it('makes one segment per text, in the secondary tone and nothing else', () => {
    const segments = statusViewSegments([viewText('⬡ a: ', '● ready'), viewText('⬡ b: ', 'x')]);

    expect(segments.map(textOf)).toEqual(['⬡ a: ● ready', '⬡ b: x']);
    expect(segments.flatMap((segment) => segment.parts.map((part) => part.tone))).toEqual([
      'secondary',
      'secondary',
    ]);
    expect(segments.every((segment) => segment.priority === STATUS_PRIORITY.view)).toBe(true);
  });

  it(`makes at most ${String(STATUS_VIEWS_MAX)} segments`, () => {
    const texts = Array.from({ length: 40 }, (_, at) => viewText(`⬡ owner-${String(at)}: `, 'x'));

    expect(statusViewSegments(texts)).toHaveLength(STATUS_VIEWS_MAX);
  });
});

describe('flashSegments', () => {
  it('is one dim segment, or none without a text', () => {
    expect(flashSegments(undefined)).toEqual([]);
    const flash = viewText('⬡ a: ', 'done');

    expect(flashSegments(flash)).toEqual([
      {
        priority: STATUS_PRIORITY.flash,
        parts: [{ text: '⬡ a: done', tone: 'secondary' }],
        cut: flash.cut,
      },
    ]);
  });

  it('comes after every harness segment, before the status views, which are last', () => {
    const views = {
      flash: flashSegments(viewText('⬡ a: ', 'done')),
      status: statusViewSegments([viewText('⬡ b: ', 'x')]),
    };
    const texts = statusSegments({ info, icon: '●', views }).map(textOf);

    expect(texts.slice(0, 3)).toEqual(['● ready', 'Astra', 'context ?']);
    expect(texts.slice(-3)).toEqual(['⎇ main', '⬡ a: done', '⬡ b: x']);
  });

  it('never changes the harness segments, even when they fill the line exactly', () => {
    const views = {
      flash: flashSegments(viewText('⬡ a: ', 'done')),
      status: statusViewSegments([viewText('⬡ b: ', 'x')]),
    };
    const bare = statusSegments({ info, icon: '●' });
    const withViews = statusSegments({ info, icon: '●', views });

    for (let columns = 1; columns <= 120; columns += 1) {
      const baseline = fitStatus({ segments: bare, columns });
      const fitted = fitStatus({ segments: withViews, columns });
      const own = fitted.segments.filter((item) => item.priority < STATUS_PRIORITY.flash);

      expect(own.map(textOf), `columns ${String(columns)}`).toEqual(baseline.segments.map(textOf));
      const width = visibleWidth(fitted.segments.map(textOf).join(' · ') + fitted.marker);

      expect(width).toBeLessThanOrEqual(
        own.length < fitted.segments.length
          ? columns
          : Math.max(columns, visibleWidth(baseline.segments.map(textOf).join(' · '))),
      );
    }
  });

  it('never displaces the state: it is dropped with the lower segments when the width is short', () => {
    const views = { flash: flashSegments(viewText('⬡ a: ', 'w'.repeat(60))), status: [] };

    for (let columns = 5; columns <= 120; columns += 1) {
      const { segments } = fitStatus({
        segments: statusSegments({ info, icon: '●', views }),
        columns,
      });

      expect(segments[0]?.parts[0]?.text.startsWith('●')).toBe(true);
    }
  });
});

describe('statusSegments with views', () => {
  it('is the same without views as before, whether none or an empty set is given', () => {
    const before = statusSegments({ info, icon: '●' });

    expect(statusSegments({ info, icon: '●', views: undefined })).toEqual(before);
    expect(statusSegments({ info, icon: '●', views: { flash: [], status: [] } })).toEqual(before);
  });

  it('puts the views after the branch, the last of the line', () => {
    const views = { flash: [], status: statusViewSegments([viewText('⬡ build: ', 'compiling')]) };
    const texts = statusSegments({ info, icon: '●', views }).map(textOf);

    expect(texts.at(-1)).toBe('⬡ build: compiling');
    expect(texts.at(-2)).toBe('⎇ main');
  });

  it('never draws a row wider than the screen, and keeps the state, at every width', () => {
    const views = {
      flash: [],
      status: statusViewSegments(
        Array.from({ length: 4 }, (_, at) => viewText(`⬡ owner-${String(at)}: `, 'x'.repeat(50))),
      ),
    };
    const segments = statusSegments({ info, icon: '●', views });

    for (let columns = 5; columns <= 200; columns += 1) {
      const { segments: kept, marker } = fitStatus({ segments, columns });
      const row = `${kept.map(textOf).join(' · ')}${marker}`;

      expect(visibleWidth(row)).toBeLessThanOrEqual(columns);
      expect(kept[0]?.parts[0]?.text.startsWith('●')).toBe(true);
    }
  });
});

describe('a view segment cut to the room the harness leaves', () => {
  const bare = statusSegments({ info, icon: '●' });
  const plainWidth = visibleWidth(lineOf(fitStatus({ segments: bare, columns: 200 })));
  const SEPARATOR_CELLS = 3;
  const withRoom = (params: { views: ViewSegmentText[]; room: number }) =>
    fitStatus({
      segments: statusSegments({
        info,
        icon: '●',
        views: { flash: [], status: statusViewSegments(params.views) },
      }),
      columns: plainWidth + SEPARATOR_CELLS + params.room,
    });

  it('shows the text cut with an ellipsis, the owner whole, and no marker', () => {
    const fitted = withRoom({ views: [viewText('⬡ build: ', 'compiling a lot')], room: 14 });

    expect(fitted.segments.map(textOf).at(-1)).toBe('⬡ build: comp…');
    expect(fitted.marker).toBe('');
    expect(visibleWidth(lineOf(fitted))).toBe(plainWidth + SEPARATOR_CELLS + 14);
  });

  it('shows the owner and the least text, and nothing a cell short of it', () => {
    const head = '⬡ build: ';
    const least = visibleWidth(head) + MIN_VIEW_TEXT_CELLS;
    const shown = withRoom({ views: [viewText(head, 'compiling a lot')], room: least });
    const absent = withRoom({ views: [viewText(head, 'compiling a lot')], room: least - 1 });

    expect(shown.segments.map(textOf).at(-1)).toBe('⬡ build: com…');
    expect(absent.segments.map(textOf)).toEqual(
      fitStatus({ segments: bare, columns: 200 }).segments.map(textOf),
    );
    expect(absent.marker).toBe('');
  });

  it('shows a text that fits the room whole, however short', () => {
    const fitted = withRoom({ views: [viewText('⬡ build: ', 'ok')], room: 11 });

    expect(fitted.segments.map(textOf).at(-1)).toBe('⬡ build: ok');
  });

  it('is the line without views, marker included, at every width where no view shows', () => {
    const views = {
      flash: flashSegments(viewText('⬡ build: ', 'Build done — all green')),
      status: statusViewSegments([viewText('⬡ ci: ', 'compiling a lot of things')]),
    };
    const withViews = statusSegments({ info, icon: '●', views });
    let absent = 0;

    for (let columns = 1; columns <= 200; columns += 1) {
      const fitted = fitStatus({ segments: withViews, columns });

      if (fitted.segments.some((item) => item.priority >= STATUS_PRIORITY.flash)) continue;

      absent += 1;
      expect(lineOf(fitted), `columns ${String(columns)}`).toBe(
        lineOf(fitStatus({ segments: bare, columns })),
      );
    }

    expect(absent).toBeGreaterThan(0);
  });

  it('does not show a cut that is wider than the room it was given', () => {
    const wide: ViewSegmentText = {
      text: terminalLine(`⬡ w: ${'x'.repeat(60)}`),
      cut: () => terminalLine('⬡ w: 日本語日本語'),
    };
    const fitted = withRoom({ views: [wide], room: 12 });

    expect(fitted.segments.map(textOf)).toEqual(
      fitStatus({ segments: bare, columns: 200 }).segments.map(textOf),
    );
    expect(visibleWidth(lineOf(fitted))).toBeLessThanOrEqual(plainWidth + SEPARATOR_CELLS + 12);
  });

  it('stops at the first view not shown: a later one that would fit is hidden behind it', () => {
    const flash = flashSegments(viewText('⬡ a: ', 'w'.repeat(60)));
    const status = statusViewSegments([viewText('⬡ b: ', 'x')]);
    const room = 8;
    const columns = plainWidth + SEPARATOR_CELLS + room;
    const statusAlone = fitStatus({
      segments: statusSegments({ info, icon: '●', views: { flash: [], status } }),
      columns,
    });
    const both = fitStatus({
      segments: statusSegments({ info, icon: '●', views: { flash, status } }),
      columns,
    });

    expect(statusAlone.segments.map(textOf).at(-1)).toBe('⬡ b: x');
    expect(both.segments.map(textOf)).toEqual(
      fitStatus({ segments: bare, columns: 200 }).segments.map(textOf),
    );
    expect(both.marker).toBe('');
  });

  it('never cuts the owner, and never draws past the line, at any width', () => {
    const views = {
      flash: flashSegments(viewText('⬡ build: ', 'Build done — all green +1')),
      status: statusViewSegments([
        viewText('⬡ ci: ', '日本語のテキスト😀😀😀 wide'),
        viewText('⬡ lint: ', 'warnings'),
      ]),
    };
    const withViews = statusSegments({ info, icon: '●', views });

    for (let columns = 1; columns <= 200; columns += 1) {
      const fitted = fitStatus({ segments: withViews, columns });
      const baseline = lineOf(fitStatus({ segments: bare, columns }));
      const marks = fitted.segments.map(textOf).filter((text) => text.startsWith('⬡'));

      expect(visibleWidth(lineOf(fitted))).toBeLessThanOrEqual(
        marks.length > 0 ? columns : Math.max(columns, visibleWidth(baseline)),
      );

      for (const text of marks) {
        expect(
          ['⬡ build: ', '⬡ ci: ', '⬡ lint: '].some((head) => text.startsWith(head)),
          `${String(columns)}: ${text}`,
        ).toBe(true);
      }
    }
  });
});
