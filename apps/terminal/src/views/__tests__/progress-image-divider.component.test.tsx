import { visibleWidth } from '@earendil-works/pi-tui';
import { describe, expect, it } from 'vitest';
import { attachmentRefSchema } from '@sheavly/protocol/attachment/attachment.validator';
import type { ViewComponentOf } from '@sheavly/protocol/view/view.types';
import { DividerView } from '../divider.component.js';
import { ImageView } from '../image.component.js';
import { ProgressView } from '../progress.component.js';
import { drawRows } from '../testing/draw-view.fake.js';

type Progress = ViewComponentOf<'progress'>;

const ATTACHMENT = attachmentRefSchema.parse('0b9f3b0e-1c2d-4e5f-8a9b-0c1d2e3f4a5b');

function progressRows(params: { component: Progress; columns?: number; noColor?: boolean }) {
  const { component, columns = 80, noColor = false } = params;

  return drawRows({ node: <ProgressView component={component} />, columns, noColor });
}

describe('ProgressView', () => {
  it('draws a determinate bar with its percentage, label and state', () => {
    const rows = progressRows({
      component: { type: 'progress', value: 0.5, label: 'Compiling', state: 'running' },
    });

    expect(rows).toEqual(['[██████████░░░░░░░░░░] 50% Compiling (running)']);
  });

  it('draws done of total, rounding down so nothing reads done early', () => {
    const rows = progressRows({
      component: { type: 'progress', value: { done: 199, total: 200 }, state: 'running' },
    });

    expect(rows[0]).toContain('99% (199/200)');
    expect(rows[0]).not.toContain('█'.repeat(20));
  });

  it('draws an indeterminate bar with `?` and no percentage', () => {
    const rows = progressRows({ component: { type: 'progress', state: 'running' } });

    expect(rows).toEqual(['[▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒] ? (running)']);
  });

  it('treats done of a total of nothing as unknown', () => {
    const rows = progressRows({
      component: { type: 'progress', value: { done: 0, total: 0 }, state: 'running' },
    });

    expect(rows[0]).toContain('?');
  });

  it.each([
    ['running', '[█░░░░░░░░░░░░░░░░░░░] 5% (running)'],
    ['paused', '⚠ [█░░░░░░░░░░░░░░░░░░░] 5% (paused)'],
    ['done', '✓ [█░░░░░░░░░░░░░░░░░░░] 5% (done)'],
    ['failed', '✗ [█░░░░░░░░░░░░░░░░░░░] 5% (failed)'],
  ] as const)('tells the state %s by its word and its mark, with no colour', (state, expected) => {
    const rows = progressRows({
      component: { type: 'progress', value: 0.05, state },
      noColor: true,
    });

    expect(rows).toEqual([expected]);
  });

  it.each([20, 30, 60, 80, 120])(
    'keeps the bar between 4 and 20 cells at %i columns',
    (columns) => {
      const bar = progressRows({
        component: { type: 'progress', value: 0.5, state: 'running' },
        columns,
      })[0]?.match(/\[([█░]+)\]/u)?.[1];

      expect(bar?.length).toBeGreaterThanOrEqual(4);
      expect(bar?.length).toBeLessThanOrEqual(20);
    },
  );

  it('draws the label of runs as its words', () => {
    const rows = progressRows({
      component: {
        type: 'progress',
        value: 1,
        label: [{ text: 'all ' }, { text: 'done', strong: true }],
        state: 'done',
      },
      noColor: true,
    });

    expect(rows[0]).toContain('100% all done (done)');
  });
});

describe('ImageView', () => {
  it('draws the alt text and the attachment, saying it is an image that is not shown', () => {
    const rows = drawRows({
      node: <ImageView component={{ type: 'image', alt: 'A chart', attachment: ATTACHMENT }} />,
      columns: 80,
    });

    expect(rows).toEqual(['▨ [image: A chart]', `image not shown · attachment:${ATTACHMENT}`]);
  });

  it('draws a multi-line alt on one row, escaped', () => {
    const rows = drawRows({
      node: (
        <ImageView
          component={{ type: 'image', alt: 'a\nb\u001bc', attachment: ATTACHMENT, size: 'full' }}
        />
      ),
      columns: 120,
    });

    expect(rows[0]).toBe('▨ [image: a b\\u001bc]');
    expect(rows[1]).toContain('full');
  });
});

describe('DividerView', () => {
  it.each([20, 30, 60, 80, 120])('draws a rule as wide as the body at %i columns', (columns) => {
    const [rule] = drawRows({ node: <DividerView />, columns });

    expect(visibleWidth(rule ?? '')).toBe(columns - 2);
    expect(rule).toMatch(/^─+$/u);
  });
});
