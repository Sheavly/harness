import { stripVTControlCharacters } from 'node:util';
import { visibleWidth } from '@earendil-works/pi-tui';
import { describe, expect, it } from 'vitest';
import { feedItems } from '../../chat/testing/feed-items.fake.js';
import { AGENT_MARK } from '../../markdown/markdown.constants.js';
import { bold } from '../../render/style.utils.js';
import { itemFeed } from '../../testing/item-feed.fake.js';
import { createPalette } from '../../theme/palette.utils.js';
import { THEMES } from '../../theme/theme.constants.js';
import { drawnSession, ownerSessionItems } from '../testing/session-rows.fake.js';
import { TranscriptSink } from '../transcript-sink.service.js';

const MARK = `${AGENT_MARK} `;

/** A sink on a view `columns` wide that records the rows it prints. */
function sinkOn(columns: number) {
  const rows: string[] = [];
  const sink = new TranscriptSink({
    columns,
    palette: createPalette(THEMES.default),
    print: (line) => void rows.push(line),
    setLive: () => undefined,
    requestRender: () => undefined,
  });

  return { sink, rows };
}

describe('the conversation is at column 0 and what the harness says is two columns in', () => {
  const { plain } = drawnSession({ columns: 80, items: ownerSessionItems() });

  it('keeps the user’s message and the agent’s words at column 0, the agent’s first line marked', () => {
    expect(plain).toContain(
      '› Hello read a few files and then start a sub agent that sleeps for 10 seconds',
    );
    expect(plain).toContain(
      `${MARK}The sleep sub-agent is still running, so I'm waiting for its report.`,
    );
    expect(plain).toContain(
      `${MARK}The sub-agent finished after about eleven seconds and reported back.`,
    );
    // Not indented, not marked again: the rest of the reply is as written.
    expect(plain).toContain('- docs/overview.md describes the layers');
    expect(plain.filter((row) => row.startsWith(MARK))).toHaveLength(2);
  });

  it('draws the harness’s notices and steps at column 2, their details at 4 and 6', () => {
    expect(plain).toContain('  ＋ agents-md added context (5301 chars)');
    expect(plain).toContain('  ⏺ Read overview doc');
    expect(plain).toContain('    ⎿ ✓ read docs/overview.md lines 1–40 (of 420) · 0.0s');
    expect(plain).toContain('      1  line 1 of docs/overview.md');
    expect(plain).toContain('      ▸ 36 more lines · /output 1');
  });

  it('puts nothing else in the harness’s columns, and nothing of the harness at column 0', () => {
    const harness = plain.filter((row) => /^ {2}\S/.test(row) || /^ {4,}\S/.test(row));
    const conversation = plain.filter((row) => /^\S/.test(row));

    expect(harness.length).toBeGreaterThan(10);

    for (const row of conversation) {
      expect(row.startsWith('›') || row.startsWith(MARK) || row.startsWith('- ')).toBe(true);
    }
  });

  it('moves a block the user asked for and a notice of the screen’s own in by two as well', () => {
    const { sink, rows } = sinkOn(40);

    sink.block('first\n\nsecond');
    sink.notice('lost the feed');

    expect(rows.map((row) => stripVTControlCharacters(row))).toEqual([
      '',
      '  first',
      '',
      '  second',
      '',
      '  lost the feed',
    ]);
  });

  it('wraps a harness line that is too wide under its text, never back at column 0', () => {
    const { sink, rows } = sinkOn(20);

    sink.write('⏺ Run the long checks  $ npm run check\n');

    expect(rows).toEqual(['  ⏺ Run the long', '    checks  $ npm', '    run check']);
  });

  it('indents a line written in pieces once', () => {
    const { sink, rows } = sinkOn(40);

    sink.write('half a ');
    sink.write('line\nnext\n');

    expect(rows).toEqual(['  half a line', '  next']);
  });
});

describe('the sub-agent is two rows when it completed, and keeps every row when it did not', () => {
  const rowsOf = (ending: 'completed' | 'failed' | 'interrupted' = 'completed') =>
    drawnSession({ columns: 80, items: ownerSessionItems({ ending }) });

  it('draws one row for its start and one for its end, with the task’s last line under it', () => {
    const { plain } = rowsOf();
    const agent = plain.filter((row) => row.includes('Sleep 10 seconds') || row.includes('⎿ done'));

    expect(agent).toEqual([
      '  ◆ Sleep 10 seconds · running as t1',
      '  ◆ Sleep 10 seconds · completed t1 · 11.5s',
      '    ⎿ done',
    ]);

    for (const gone of ['started', 'Sub-agent that sleeps', 'running in background', '✓ t1']) {
      expect(plain.some((row) => row.includes(gone))).toBe(false);
    }
  });

  it('keeps a failed sub-agent’s card and its task’s failure, the mark in the error colour', () => {
    const { plain, rows } = rowsOf('failed');

    expect(plain).toContain('  ◆ Sleep 10 seconds failed');
    expect(plain).toContain('  ✗ t1 failed · exit 1 · 11.5s · $ sub-agent: Sleep 10 seconds');
    expect(plain).toContain('    ⎿ provider overloaded');
    expect(
      rows.some((row) => row.includes(createPalette(THEMES.default).paint.status.error('✗'))),
    ).toBe(true);
  });

  it('keeps an interrupted sub-agent’s card and its cancelled task', () => {
    const { plain } = rowsOf('interrupted');

    expect(plain).toContain('  ◆ Sleep 10 seconds interrupted');
    expect(plain).toContain('  ✗ t1 cancelled · 11.5s · $ sub-agent: Sleep 10 seconds');
    expect(plain.some((row) => row.includes('completed ·'))).toBe(false);
  });
});

describe('the agent’s marker', () => {
  const feed = feedItems();
  const step = itemFeed.toolDone({ n: 9, callId: 'c9', description: 'Run the tests' });
  const reply = (n: number, text: string) => itemFeed.messageDone({ n, text });

  it('starts a reply, and its continuation after a step interrupted it, and no other line', () => {
    const { plain } = drawnSession({
      columns: 60,
      items: [
        reply(1, 'Before the step. It goes on.\n\nA second paragraph.'),
        step,
        reply(2, 'After the step.'),
        feed.done(),
      ],
    });
    const marked = plain.filter((row) => row.startsWith(MARK));

    expect(marked).toEqual([`${MARK}Before the step. It goes on.`, `${MARK}After the step.`]);
    expect(plain).toContain('A second paragraph.');
  });

  it('never marks a continuation line of wrapped prose, nor a line inside a code fence', () => {
    const prose = 'word '.repeat(30).trim();
    const { plain } = drawnSession({
      columns: 20,
      items: [reply(1, `${prose}\n\n\`\`\`ts\nconst a = 1;\n\`\`\`\n\nafter`), feed.done()],
    });
    const reached = plain.slice(plain.findIndex((row) => row.startsWith(MARK)));

    expect(reached.filter((row) => row.startsWith(MARK))).toHaveLength(1);
    expect(
      reached.filter((row) => row.includes('word')).every((row) => /^(▎ )?word/.test(row)),
    ).toBe(true);
    expect(plain).toContain('  const a = 1;');
    expect(plain.filter((row) => row.includes('const'))).toEqual(['  const a = 1;']);
  });

  it('is bold with no colour in any theme, so cyan stays what can be acted on', () => {
    for (const theme of [THEMES.default, THEMES.colorblind]) {
      const { rows } = drawnSession({
        columns: 60,
        palette: createPalette(theme),
        items: [reply(1, 'Words.'), feed.done()],
      });
      const row = rows.find((candidate) => candidate.includes('Words.'));

      expect(row).toBe(`${bold(AGENT_MARK)} Words.`);
    }
  });

  it('is coloured as the colourblind theme says for the rows around it, and not for itself', () => {
    const palette = createPalette(THEMES.colorblind);
    const { rows } = drawnSession({ columns: 80, palette, items: ownerSessionItems() });

    expect(rows.some((row) => row.includes(palette.paint.status.success('completed')))).toBe(true);
    expect(
      rows
        .filter((row) => row.includes(AGENT_MARK))
        .every((row) => row.startsWith(bold(AGENT_MARK))),
    ).toBe(true);
  });
});

describe('no row is wider than the screen, whatever the width', () => {
  it.each([20, 40, 60, 80, 120])('at %i columns', (columns) => {
    const { plain } = drawnSession({ columns, items: ownerSessionItems({ long: true }) });
    // The user's own message is the terminal's to wrap; every other row is cut or wrapped to the width.
    const checked = plain.filter((row) => !row.startsWith('›'));

    expect(checked.length).toBeGreaterThan(10);
    for (const row of checked) expect(visibleWidth(row)).toBeLessThanOrEqual(columns);
    expect(plain.some((row) => row.startsWith('  ⏺'))).toBe(true);
  });
});
