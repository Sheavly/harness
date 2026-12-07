import { describe, expect, it } from 'vitest';
import { reflowRescue, resizeRescueEnabled } from '../reflow.utils.js';
import { RESIZE_REFLOW_TERM_PROGRAMS, RESIZE_REFLOW_VARIABLES } from '../react-screen.constants.js';

const rule = (width: number) => '─'.repeat(width);

describe('resizeRescueEnabled', () => {
  it.each(RESIZE_REFLOW_VARIABLES)('is on where %s is set', (name) => {
    expect(resizeRescueEnabled({ [name]: '1' })).toBe(true);
    expect(resizeRescueEnabled({ [name]: '' })).toBe(false);
  });

  it.each(RESIZE_REFLOW_TERM_PROGRAMS)('is on for TERM_PROGRAM=%s', (program) => {
    expect(resizeRescueEnabled({ TERM_PROGRAM: program })).toBe(true);
  });

  it('is off for a terminal that is not known to reflow', () => {
    expect(resizeRescueEnabled({})).toBe(false);
    expect(resizeRescueEnabled({ TERM_PROGRAM: 'Apple_Terminal', TERM: 'xterm' })).toBe(false);
  });

  it('is forced off or on by SHEAVLY_RESIZE_RESCUE', () => {
    expect(resizeRescueEnabled({ TMUX: '/tmp/x', SHEAVLY_RESIZE_RESCUE: '0' })).toBe(false);
    expect(resizeRescueEnabled({ SHEAVLY_RESIZE_RESCUE: '1' })).toBe(true);
    expect(resizeRescueEnabled({ TMUX: '/tmp/x', SHEAVLY_RESIZE_RESCUE: 'yes' })).toBe(true);
    expect(resizeRescueEnabled({ SHEAVLY_RESIZE_RESCUE: 'yes' })).toBe(false);
  });
});

describe('reflowRescue limits', () => {
  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY, 1.5, undefined as unknown as number])(
    'does nothing for columns %s',
    (columns) => {
      const rows = [rule(80), '> '];

      expect(reflowRescue({ rows, columns, cursor: { x: 2, y: 1 } })).toBe('');
      expect(reflowRescue({ rows, columns, cursor: undefined })).toBe('');
    },
  );

  it('never moves up over more rows than the footer occupies at the new width', () => {
    const upCount = (text: string) =>
      text === '' ? 0 : Number(text.slice('\u001b['.length, -'A'.length));
    const erased = (text: string) => text.split('\u001b[2K\u001b[1A').length - 1;

    for (let columns = 1; columns <= 300; columns += 1) {
      for (const count of [0, 1, 2, 5, 50, 200]) {
        for (const oldWidth of [1, columns + 1, 80, 300]) {
          const rows = Array.from({ length: count }, () => 'x'.repeat(oldWidth));
          const height = rows.reduce((sum, row) => sum + Math.ceil(row.length / columns), 0);
          const caret = { x: oldWidth + columns, y: Math.max(count - 1, 0) };

          expect(upCount(reflowRescue({ rows, columns, cursor: caret }))).toBeLessThanOrEqual(
            height,
          );
          expect(erased(reflowRescue({ rows, columns, cursor: undefined }))).toBeLessThanOrEqual(
            height,
          );
        }
      }
    }
  });
});

describe('reflowRescue', () => {
  it('is empty when no row is wider than the new width', () => {
    expect(
      reflowRescue({ rows: ['ready', rule(40), '> '], columns: 50, cursor: { x: 2, y: 2 } }),
    ).toBe('');
    expect(reflowRescue({ rows: ['ready', rule(40)], columns: 50, cursor: undefined })).toBe('');
  });

  it('moves the caret up by the rows the reflow added above it', () => {
    // 80 -> 50: each 80-wide row above the caret wraps into two.
    const rows = [rule(80), 'ready', rule(80), '> '];

    expect(reflowRescue({ rows, columns: 50, cursor: { x: 2, y: 3 } })).toBe('\u001b[2A');
    // 80 -> 30: three rows each.
    expect(reflowRescue({ rows, columns: 30, cursor: { x: 2, y: 3 } })).toBe('\u001b[4A');
  });

  it('counts only the rows above the caret, and the part of its own row before it', () => {
    const rows = ['ready', '> ', rule(80)];

    expect(reflowRescue({ rows, columns: 50, cursor: { x: 2, y: 1 } })).toBe('');
    expect(reflowRescue({ rows, columns: 50, cursor: { x: 60, y: 1 } })).toBe('\u001b[1A');
  });

  it('measures wide characters as the terminal draws them', () => {
    const rows = ['日本語'.repeat(10), '> '];

    expect(reflowRescue({ rows, columns: 40, cursor: { x: 2, y: 1 } })).toBe('\u001b[1A');
  });

  it('erases the whole reflowed footer and moves down again when there is no caret', () => {
    const rows = [rule(80), 'waiting', rule(80)];
    // 3 rows + the blank row under them + 2 added = 6 rows, then down 3 so Ink's erase of its 4 is blank.
    const erase = '\u001b[2K\u001b[1A'.repeat(5) + '\u001b[2K\u001b[G';

    expect(reflowRescue({ rows, columns: 50, cursor: undefined })).toBe(`${erase}\u001b[3B`);
  });
});
