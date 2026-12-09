import { CURSOR_MARKER, stripTerminalSequences, visibleWidth } from '@earendil-works/pi-tui';
import { describe, expect, it } from 'vitest';
import { defaultPalette } from '../../theme/palette.utils.js';
import { editorFrame, liveLayout, transcriptRows } from '../layout.utils.js';
import { APPROVAL_UNFIT_HINTS } from '../react-screen.constants.js';
import type { ReactScreenProps } from '../react-screen.types.js';

function frame(patch: Partial<ReactScreenProps> = {}): ReactScreenProps {
  return {
    history: [],
    live: '',
    approval: '',
    queue: '',
    status: { state: 'ready', model: 'Fast', mode: 'ask', tasks: 0 },
    colors: defaultPalette.colors,
    editor: { lines: ['border', 'input', 'border'], cursor: { x: 0, y: 1 } },
    columns: 80,
    rows: 24,
    ...patch,
  };
}

/** Every row the footer draws: the tail, the status line, then the rows under it. */
function footerRows(layout: ReturnType<typeof liveLayout>): string[] {
  return [...layout.tail, 'STATUS', ...layout.lines];
}

describe('editorFrame', () => {
  it('keeps the caret in display columns and removes private markers', () => {
    const result = editorFrame([`界${CURSOR_MARKER}\u001b_pi:fc\u0007x\u001b_pi:/fc\u0007`]);

    expect(result).toEqual({ lines: ['界x'], cursor: { x: 2, y: 0 } });
  });
});

describe('transcriptRows', () => {
  it('splits a huge line into bounded static items, retaining styles and blank lines', () => {
    const lines = transcriptRows({ text: `\u001b[31m${'界'.repeat(1000)}\u001b[0m`, columns: 40 });

    expect(lines.length).toBeGreaterThan(24);
    expect(lines.every((line) => visibleWidth(line) <= 40)).toBe(true);
    expect(lines.map(stripTerminalSequences).join('')).toBe('界'.repeat(1000));
    expect(transcriptRows({ text: '', columns: 40 })).toEqual(['']);
  });
});

describe('liveLayout', () => {
  it('draws the unfinished reply above the status line, never under it', () => {
    const layout = liveLayout(frame({ live: 'one\ntwo' }));

    expect(footerRows(layout)).toEqual(['one', 'two', 'STATUS', 'border', 'input', 'border']);
    expect(layout.lines).not.toContain('one');
  });

  it('keeps the newest rows of the reply and preserves the editor and queue', () => {
    const layout = liveLayout(frame({ live: 'one\ntwo\nthree\nfour', queue: 'queued', rows: 8 }));

    expect(layout.tail).toEqual(['three', 'four']);
    expect(layout.lines).toEqual(['queued', 'border', 'input', 'border']);
    expect(footerRows(layout).length).toBeLessThan(8);
  });

  it('counts the rows above the status line in the cursor row', () => {
    const layout = liveLayout(frame({ live: 'one\ntwo', queue: 'queued' }));
    const rows = footerRows(layout);

    expect(rows[layout.cursor?.y ?? 0]).toBe('input');
  });

  it('puts the cursor on the input row with a reply and an approval both showing', () => {
    const layout = liveLayout(frame({ live: 'one\ntwo', approval: 'command\nchoice', rows: 14 }));

    expect(layout.tail).toEqual(['one', 'two']);
    expect(footerRows(layout)[layout.cursor?.y ?? 0]).toBe('input');
  });

  it('does not keep any reply rows when there is no room for them', () => {
    const layout = liveLayout(frame({ live: 'one\ntwo', queue: 'queued', rows: 5 }));

    expect(layout.tail).toEqual([]);
    expect(layout.lines).toEqual(['border', 'input', 'border']);
  });

  it('blocks confirmation when the complete approval cannot fit', () => {
    const layout = liveLayout(frame({ approval: 'command\nconcerns\nchoice\nhint', rows: 8 }));

    expect(layout.approvalFits).toBe(false);
    expect(layout.lines.join('\n')).toContain('Enlarge terminal or Esc to skip');
    expect(footerRows(layout).length).toBeLessThan(8);
  });

  it('says why confirmation is blocked when the editor leaves the approval no row', () => {
    const layout = liveLayout(frame({ approval: 'command\nchoice', rows: 5 }));

    expect(layout.approvalFits).toBe(false);
    expect(layout.lines.join('\n')).toContain('Enlarge terminal or Esc to skip');
    expect(footerRows(layout).length).toBeLessThan(5);
  });

  it('says that the approval does not fit, and that Esc skips, at every width from 10 to 120 and 1 to 5 rows', () => {
    const approval = 'command\nconcerns\nchoice\nhint\nmore\nmore';

    for (let columns = 10; columns <= 120; columns++) {
      for (let rows = 1; rows <= 5; rows++) {
        const layout = liveLayout(frame({ columns, rows, approval }));
        const hint = layout.statusNotice ?? layout.lines.find((row) => row.includes('Esc')) ?? '';
        const at = `${columns} columns, ${rows} rows`;

        expect(layout.approvalFits, at).toBe(false);
        // A whole hint from the list, never a cut one, and it fits the width.
        expect(APPROVAL_UNFIT_HINTS as readonly string[], at).toContain(hint);
        expect(visibleWidth(hint), at).toBeLessThanOrEqual(columns);
        // At two rows or fewer the status line gives way to it; above that it is under the status line.
        expect(layout.statusNotice !== undefined, at).toBe(rows <= 2);
        if (columns >= 18) expect(hint, at).toMatch(/fit.*Esc/);
        if (columns >= 54) expect(hint, at).toContain('Esc to skip.');
      }
    }
  });

  it('keeps Esc to skip at 40 columns, where a cut would have lost it', () => {
    const layout = liveLayout(frame({ columns: 40, approval: 'a\nb\nc\nd\ne\nf', rows: 6 }));

    expect(layout.lines.join('\n')).toContain('Preview does not fit. Esc to skip.');
  });

  it('says nothing about fit when the approval fits', () => {
    const layout = liveLayout(frame({ approval: 'command\nchoice', rows: 12 }));

    expect(layout.statusNotice).toBeUndefined();
    expect(layout.approvalFits).toBe(true);
  });

  it('never lets the reply displace a waiting approval or the editor', () => {
    const layout = liveLayout(
      frame({ live: 'one\ntwo\nthree', approval: 'command\nchoice', rows: 9 }),
    );

    expect(layout.approvalFits).toBe(true);
    expect(layout.lines.join('\n')).toContain('command\nchoice');
    expect(layout.lines.slice(-3)).toEqual(['border', 'input', 'border']);
    expect(footerRows(layout).length).toBeLessThan(9);
  });

  it('draws nothing above the status line when there is no unfinished reply', () => {
    expect(liveLayout(frame()).tail).toEqual([]);
  });

  it('draws every queued message on its own row under the status line, before the editor', () => {
    const queue = ['⏳ 2 queued', '  "one"', '  "two"'].join('\n');
    const layout = liveLayout(frame({ queue }));

    expect(layout.lines).toEqual([
      '⏳ 2 queued',
      '  "one"',
      '  "two"',
      'border',
      'input',
      'border',
    ]);
    expect(footerRows(layout)[layout.cursor?.y ?? 0]).toBe('input');
  });

  it('cuts a queue row wider than the screen with …, never mid-word without a sign', () => {
    const layout = liveLayout(
      frame({ columns: 20, queue: `⏳ 1 queued\n  "${'word '.repeat(20)}"` }),
    );
    const row = layout.lines[1] ?? '';

    expect(visibleWidth(row)).toBeLessThanOrEqual(20);
    expect(stripTerminalSequences(row).endsWith('…')).toBe(true);
  });

  it('keeps the count row and ends with … when the queue does not fit, never taking the editor’s rows', () => {
    const queue = ['⏳ 9 queued', '  "a"', '  "b"', '  "c"', '  … 6 more'].join('\n');
    // 24 rows leave room; at 7 the capacity is 5: editor 3, so two rows are left for the queue.
    const layout = liveLayout(frame({ queue, rows: 7 }));

    expect(layout.lines).toEqual(['⏳ 9 queued', '…', 'border', 'input', 'border']);
    expect(layout.lines.slice(-3)).toEqual(['border', 'input', 'border']);
  });

  it('shows only the count row when one row is left', () => {
    const queue = ['⏳ 9 queued', '  "a"'].join('\n');

    expect(liveLayout(frame({ queue, rows: 6 })).lines).toEqual([
      '⏳ 9 queued',
      'border',
      'input',
      'border',
    ]);
  });

  it.each([60, 80, 120])(
    'never exceeds its capacity with a queue, an approval and a reply at %i columns',
    (columns) => {
      for (let rows = 2; rows <= 30; rows++) {
        const layout = liveLayout(
          frame({
            columns,
            rows,
            live: 'reply\n'.repeat(40),
            queue: ['⏳ 9 queued', '  "a"', '  "b"', '  "c"', '  … 6 more'].join('\n'),
            approval: 'question\nchoice one\nchoice two\nhint',
          }),
        );

        // The status line is one row, and the terminal keeps one for the cursor to rest on.
        expect(footerRows(layout).length).toBeLessThan(rows);
      }
    },
  );

  it.each([2, 3, 4, 5, 6, 8, 10, 24])('bounds the footer at %i rows', (rows) => {
    const layout = liveLayout(
      frame({
        rows,
        live: 'large\n'.repeat(100),
        queue: 'queued',
        approval: 'long\n'.repeat(100),
      }),
    );

    expect(footerRows(layout).length).toBeLessThan(rows);
  });
});

const viewRows = (count: number) => Array.from({ length: count }, (_, at) => `v${String(at)}`);

describe('liveLayout with live views', () => {
  it('puts the views between the reply and the status line, and counts them in the caret row', () => {
    const without = liveLayout(frame({ live: 'reply' }));
    const layout = liveLayout(frame({ live: 'reply', views: viewRows(3) }));

    expect(layout.views).toEqual(['v0', 'v1', 'v2']);
    expect(layout.tail).toEqual(['reply']);
    expect(layout.cursor?.y).toBe((without.cursor?.y ?? 0) + 3);
  });

  it('gives the views what the queue leaves, and the reply what the views leave', () => {
    // 6 rows: 4 usable, the editor takes 3, one is left: the queue's count row takes it.
    const tight = liveLayout(frame({ rows: 6, queue: '1 waiting', views: viewRows(3), live: 'r' }));

    expect(tight.lines[0]).toBe('1 waiting');
    expect(tight.views).toEqual([]);
    expect(tight.tail).toEqual([]);

    // 7 rows: two are left, the queue takes one, the views the other, the reply none.
    const roomy = liveLayout(frame({ rows: 7, queue: '1 waiting', views: viewRows(3), live: 'r' }));

    expect(roomy.views).toEqual(['v0']);
    expect(roomy.tail).toEqual([]);
  });

  it('keeps the approval and the editor before the views', () => {
    const layout = liveLayout(frame({ rows: 8, approval: 'Allow?', views: viewRows(4) }));

    expect(layout.lines).toContain('Allow?');
    expect(layout.lines.filter((line) => line === 'input')).toHaveLength(1);
    expect(layout.views.length).toBeLessThan(4);
  });

  it('draws no views when none are given', () => {
    expect(liveLayout(frame()).views).toEqual([]);
  });
});
