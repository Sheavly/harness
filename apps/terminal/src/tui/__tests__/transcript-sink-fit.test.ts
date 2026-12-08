import { visibleWidth } from '@earendil-works/pi-tui';
import { describe, expect, it } from 'vitest';
import { harnessRows } from '../harness-rows.utils.js';
import { drawnSession, ownerSessionItems } from '../testing/session-rows.fake.js';

const WIDTHS = Array.from({ length: 112 }, (_, index) => index + 9);
/** The user's own message is the terminal's to wrap; every other row must fit. */
const notEcho = (row: string) => !row.startsWith('›');
/** The rows a look cuts itself: a step's result and its output preview (not a failure's or a change's line). */
const cutByLook = (row: string) =>
  /^ {4}⎿ [✓✗]/.test(row) || (/^ {6}\S/.test(row) && !/\/(errors|changes)/.test(row));

describe('the look’s width plus the harness indent fits the screen, end to end', () => {
  it.each([false, true])(
    'draws no row wider than the screen at widths 9 to 120 (long lines %s)',
    (long) => {
      for (const columns of WIDTHS) {
        const { plain } = drawnSession({ columns, items: ownerSessionItems({ long }) });

        for (const row of plain.filter(notEcho)) {
          expect(visibleWidth(row), `${columns} columns: ${row}`).toBeLessThanOrEqual(columns);
        }
      }
    },
  );

  it('has the look cut its own rows to the width the screen gives it, with nothing left for the sink to wrap', () => {
    // A sink too wide to wrap or cut anything: what is wider than the screen was the look’s.
    for (const columns of WIDTHS) {
      const { plain } = drawnSession({
        columns,
        sinkColumns: 10_000,
        items: ownerSessionItems({ long: true }),
      });
      const cut = plain.filter(cutByLook);

      expect(cut.length).toBeGreaterThan(3);

      for (const row of cut) {
        expect(visibleWidth(row), `${columns} columns: ${row}`).toBeLessThanOrEqual(columns);
      }
    }
  });
});

describe('a harness row is never wider than the screen, however narrow', () => {
  const lines = [
    '⏺ a step with a title',
    '  ⎿ ✓ read src/a.ts · 0.0s',
    '    deep detail line',
    '      ▸ 36 more lines · /output 1',
    '◆ Sleep 10 seconds · completed t1 · 11.5s',
    'wide 日本語の行 and emoji 😀',
  ].join('\n');

  it.each([1, 2, 3, 4, 5, 6, 7, 8, 9])('at %i columns', (columns) => {
    for (const row of harnessRows({ text: lines, columns }).split('\n')) {
      expect(visibleWidth(row), row).toBeLessThanOrEqual(columns);
    }
  });

  it.each([0, -3, Number.NaN, 0.5])('does not throw or loop at %s columns', (columns) => {
    expect(() => harnessRows({ text: lines, columns })).not.toThrow();
  });
});
