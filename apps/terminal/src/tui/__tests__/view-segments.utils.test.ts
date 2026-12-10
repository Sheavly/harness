import { describe, expect, it } from 'vitest';
import { visibleWidth } from '@earendil-works/pi-tui';
import { terminalLine } from '../../views/safe-lines.utils.js';
import { STATUS_VIEWS_MAX } from '../../views/status-views.constants.js';
import { STATUS_PRIORITY } from '../status.constants.js';
import { fitStatus, statusSegments } from '../status-segments.utils.js';
import type { StatusInfo, StatusSegment } from '../tui.types.js';
import { flashSegments, statusViewSegments } from '../view-segments.utils.js';

const info: StatusInfo = {
  state: 'ready',
  model: 'Astra',
  mode: 'ask',
  tasks: 0,
  workingBranch: 'main',
};

const textOf = (segment: StatusSegment) => segment.parts.map((part) => part.text).join('');

describe('statusViewSegments', () => {
  it('makes one segment per text, in the secondary tone and nothing else', () => {
    const segments = statusViewSegments([terminalLine('⬡ a: ● ready'), terminalLine('⬡ b: x')]);

    expect(segments.map(textOf)).toEqual(['⬡ a: ● ready', '⬡ b: x']);
    expect(segments.flatMap((segment) => segment.parts.map((part) => part.tone))).toEqual([
      'secondary',
      'secondary',
    ]);
    expect(segments.every((segment) => segment.priority === STATUS_PRIORITY.view)).toBe(true);
  });

  it(`makes at most ${String(STATUS_VIEWS_MAX)} segments`, () => {
    const texts = Array.from({ length: 40 }, (_, at) => terminalLine(`⬡ owner-${String(at)}: x`));

    expect(statusViewSegments(texts)).toHaveLength(STATUS_VIEWS_MAX);
  });
});

describe('flashSegments', () => {
  it('is one dim segment, or none without a text', () => {
    expect(flashSegments(undefined)).toEqual([]);
    expect(flashSegments(terminalLine('⬡ a: done'))).toEqual([
      { priority: STATUS_PRIORITY.flash, parts: [{ text: '⬡ a: done', tone: 'secondary' }] },
    ]);
  });

  it('comes after every harness segment, before the status views, which are last', () => {
    const views = {
      flash: flashSegments(terminalLine('⬡ a: done')),
      status: statusViewSegments([terminalLine('⬡ b: x')]),
    };
    const texts = statusSegments({ info, icon: '●', views }).map(textOf);

    expect(texts.slice(0, 3)).toEqual(['● ready', 'Astra', 'context ?']);
    expect(texts.slice(-3)).toEqual(['⎇ main', '⬡ a: done', '⬡ b: x']);
  });

  it('never changes the harness segments, even when they fill the line exactly', () => {
    const views = {
      flash: flashSegments(terminalLine('⬡ a: done')),
      status: statusViewSegments([terminalLine('⬡ b: x')]),
    };
    const bare = statusSegments({ info, icon: '●' });
    const withViews = statusSegments({ info, icon: '●', views });

    for (let columns = 1; columns <= 120; columns += 1) {
      const baseline = fitStatus({ segments: bare, columns });
      const fitted = fitStatus({ segments: withViews, columns });
      const own = fitted.segments.filter((item) => item.priority < STATUS_PRIORITY.flash);

      expect(own.map(textOf), `columns ${String(columns)}`).toEqual(baseline.segments.map(textOf));
      expect(
        visibleWidth(fitted.segments.map(textOf).join(' · ') + fitted.marker),
      ).toBeLessThanOrEqual(
        Math.max(columns, visibleWidth(baseline.segments.map(textOf).join(' · '))),
      );
    }
  });

  it('never displaces the state: it is dropped with the lower segments when the width is short', () => {
    const views = { flash: flashSegments(terminalLine(`⬡ a: ${'w'.repeat(60)}`)), status: [] };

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
    const views = { flash: [], status: statusViewSegments([terminalLine('⬡ build: compiling')]) };
    const texts = statusSegments({ info, icon: '●', views }).map(textOf);

    expect(texts.at(-1)).toBe('⬡ build: compiling');
    expect(texts.at(-2)).toBe('⎇ main');
  });

  it('never draws a row wider than the screen, and keeps the state, at every width', () => {
    const views = {
      flash: [],
      status: statusViewSegments(
        Array.from({ length: 4 }, (_, at) =>
          terminalLine(`⬡ owner-${String(at)}: ${'x'.repeat(50)}`),
        ),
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

  it('marks what was left out when only the views do not fit', () => {
    const views = {
      flash: [],
      status: statusViewSegments([terminalLine('⬡ build: compiling a lot')]),
    };
    const plain = fitStatus({ segments: statusSegments({ info, icon: '●' }), columns: 200 });
    const columns = plain.segments.map(textOf).join(' · ').length + 3;
    const fitted = fitStatus({ segments: statusSegments({ info, icon: '●', views }), columns });

    expect(plain.marker).toBe('');
    expect(fitted.marker).toBe(' …');
    expect(fitted.segments.map(textOf)).toEqual(plain.segments.map(textOf));
  });
});
