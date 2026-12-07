import { visibleWidth } from '@earendil-works/pi-tui';
import { stripVTControlCharacters } from 'node:util';
import { describe, expect, it } from 'vitest';
import {
  MAX_KEPT_OUTPUTS,
  MAX_KEPT_OUTPUT_CHARS,
  NO_OUTPUTS_TEXT,
  STEP_OUTPUT_FIRST_LINES,
  STEP_OUTPUT_LAST_LINES,
} from '../outputs.constants.js';
import type { DrawnStepPreview } from '../outputs.types.js';
import { StepOutputLog } from '../step-output-log.service.js';
import { collapsedStepOutput, stepOutputsText } from '../step-output-text.utils.js';

const plain = (text: string) => stripVTControlCharacters(text);
const tail = (rows: string[], hidden: number): DrawnStepPreview => ({
  kind: 'tail',
  heading: undefined,
  rows,
  hidden,
  number: hidden > 0 ? 2 : undefined,
});

describe('collapsedStepOutput', () => {
  it('puts the marker of a command above its last lines: what is cut came before them', () => {
    expect(plain(collapsedStepOutput({ preview: tail(['x', 'y'], 8), columns: 80 }))).toBe(
      '    ▸ 8 earlier lines · /output 2\n    x\n    y\n',
    );
  });

  it('says one earlier line in the singular and draws no marker when nothing is hidden', () => {
    expect(plain(collapsedStepOutput({ preview: tail(['x'], 1), columns: 80 }))).toContain(
      '1 earlier line · /output',
    );
    expect(plain(collapsedStepOutput({ preview: tail(['x'], 0), columns: 80 }))).toBe('    x\n');
  });

  it('puts a search’s count first and its marker last: what is cut comes after the first matches', () => {
    const preview: DrawnStepPreview = {
      kind: 'matches',
      heading: '12 matches in 4 files',
      rows: ['a.ts:1', 'a.ts:2'],
      hidden: 10,
      number: 3,
    };

    expect(plain(collapsedStepOutput({ preview, columns: 80 }))).toBe(
      '    12 matches in 4 files\n    a.ts:1\n    a.ts:2\n    ▸ 10 more matches · /output 3\n',
    );
  });

  it.each([60, 40, 20])('cuts a long row with … so no row is wider than %i columns', (columns) => {
    const long = `${'x'.repeat(200)}日本語🚀${'y'.repeat(50)}`;
    const rows = plain(
      collapsedStepOutput({ preview: tail([long, '日本語日本語日本語日本語'], 0), columns }),
    )
      .split('\n')
      .filter((row) => row !== '');

    for (const row of rows) expect(visibleWidth(row)).toBeLessThanOrEqual(columns);
    expect(rows[0]).toContain('…');
  });

  it('keeps a short row whole, a wide one included, when it fits', () => {
    expect(plain(collapsedStepOutput({ preview: tail(['日本語🚀'], 0), columns: 40 }))).toBe(
      '    日本語🚀\n',
    );
  });

  it('is dim in colour and has the same words without it', () => {
    const drawn = collapsedStepOutput({ preview: tail(['x'], 0), columns: 40 });

    expect(drawn).not.toBe('    x\n');
    expect(plain(drawn)).toBe('    x\n');
  });
});

describe('StepOutputLog', () => {
  it('numbers outputs from 1 in the order kept and drops escape codes', () => {
    const log = new StepOutputLog();

    log.keep({ title: 'a', content: '\u001b[31mred\u001b[0m', lines: 1 });
    log.keep({ title: 'b', content: 'two', lines: 1 });

    expect(log.outputs.map(({ number }) => number)).toEqual([1, 2]);
    expect(log.outputs[0]?.content).toBe('red');
  });

  it('keeps no more than MAX_KEPT_OUTPUTS, the oldest giving way, and numbers go on', () => {
    const log = new StepOutputLog();

    for (let i = 0; i < MAX_KEPT_OUTPUTS + 5; i++) {
      log.keep({ title: `t${i}`, content: 'x', lines: 1 });
    }

    expect(log.outputs).toHaveLength(MAX_KEPT_OUTPUTS);
    expect(log.outputs[0]?.number).toBe(6);
    expect(log.outputs.at(-1)?.number).toBe(MAX_KEPT_OUTPUTS + 5);
  });

  it('keeps the end of an output longer than MAX_KEPT_OUTPUT_CHARS', () => {
    const log = new StepOutputLog();
    const kept = log.keep({
      title: 't',
      content: `${'a'.repeat(MAX_KEPT_OUTPUT_CHARS)}END`,
      lines: 1,
    });

    expect(kept.content).toHaveLength(MAX_KEPT_OUTPUT_CHARS);
    expect(kept.content.endsWith('END')).toBe(true);
  });

  it('numbers a file read cut at the bound from the line the kept text starts at', () => {
    const log = new StepOutputLog();
    const lines = Array.from({ length: 30_000 }, (_, index) => `const line${index + 10} = 1;`);
    const content = lines.join('\n');
    const kept = log.keep({
      title: 't',
      content,
      lines: lines.length,
      source: { lang: 'ts', firstLine: 10 },
    });
    const [first = ''] = kept.content.split('\n');
    const number = kept.source?.firstLine ?? 0;

    expect(content.length).toBeGreaterThan(300_000);
    // Line `n` of the read is `const line<n> = 1;`: the number shown for a row is the row's own.
    expect(first).toBe(`const line${number} = 1;`);
    expect(number).toBeGreaterThan(10);
  });

  it('leaves an output under the bound as stripping alone would', () => {
    const log = new StepOutputLog();
    const content = `\u001b[31mred\u001b[0m\n${'a'.repeat(MAX_KEPT_OUTPUT_CHARS - 20)}`;

    expect(log.keep({ title: 't', content, lines: 2 }).content).toBe(
      `red\n${'a'.repeat(MAX_KEPT_OUTPUT_CHARS - 20)}`,
    );
  });

  it('cuts before it strips, and starts at a line so the cut never leaves half an escape code', () => {
    const log = new StepOutputLog();
    // The bound falls just after the ESC of `ESC[31m`: the `[31m` would be left as text.
    const rest = `[31mline1\n${'z'.repeat(MAX_KEPT_OUTPUT_CHARS - 10)}`;
    const kept = log.keep({ title: 't', content: `\u001b${rest}`, lines: 2 });

    expect(kept.content).toBe('z'.repeat(MAX_KEPT_OUTPUT_CHARS - 10));
  });
});

describe('stepOutputsText', () => {
  const kept = (content: string, title = 'Run the tests  $ npm test') => {
    const log = new StepOutputLog();

    log.keep({ title, content, lines: content.split('\n').length });

    return log.outputs;
  };

  it('says there is none before any output is kept', () => {
    expect(stepOutputsText({ outputs: [], target: undefined })).toBe(NO_OUTPUTS_TEXT);
  });

  it('lists the outputs kept with their step and size', () => {
    const text = plain(stepOutputsText({ outputs: kept('a\nb\nc'), target: undefined }));

    expect(text).toContain('#1  Run the tests  $ npm test · 3 lines');
    expect(text).toContain('/output #<n> shows one in full.');
  });

  it('lists a multi-line, long title as one row cut with …, its size kept at the end', () => {
    const title = `Run it  $ node -e "console.log('a');\nconsole.log('${'b'.repeat(100)}')"`;
    const text = plain(
      stepOutputsText({ outputs: kept('a\nb', title), target: undefined, columns: 40 }),
    );
    const [, row, ...rest] = text.split('\n');

    expect(rest).toHaveLength(1);
    expect(row).toMatch(/^ {2}#1 {2}Run it {2}\$ node -e ".*… · 2 lines$/);
    expect(visibleWidth(row ?? '')).toBeLessThanOrEqual(40);
  });

  it('shows one output in full, with or without the #', () => {
    const outputs = kept('a\nb');

    for (const target of ['1', '#1']) {
      expect(plain(stepOutputsText({ outputs, target }))).toBe(
        '▾ Run the tests  $ npm test · #1\n    a\n    b',
      );
    }
  });

  it('shows the start and the end of a long one and counts the lines between', () => {
    const lines = Array.from({ length: 400 }, (_, i) => `line ${i + 1}`);
    const text = plain(stepOutputsText({ outputs: kept(lines.join('\n')), target: '1' }));
    const rows = text.split('\n');

    expect(rows).toHaveLength(1 + STEP_OUTPUT_FIRST_LINES + 1 + STEP_OUTPUT_LAST_LINES);
    expect(text).toContain(
      `… ${400 - STEP_OUTPUT_FIRST_LINES - STEP_OUTPUT_LAST_LINES} lines not shown …`,
    );
    expect(rows.at(-1)).toBe('    line 400');
  });

  it('says what to type for a number that matches nothing, or is not one', () => {
    expect(stepOutputsText({ outputs: kept('a'), target: '9' })).toBe(
      'No output #9; /output lists them.',
    );
    expect(stepOutputsText({ outputs: kept('a'), target: 'x' })).toBe(
      'x is not an output; /output lists them.',
    );
  });

  it('escapes hostile text in the title, the target and every line', () => {
    const evil = 'a\u001b]52;c;QUJD\u0007\u202eb\u0000';
    const outputs = kept(`${evil}\n\u0007bell`, `t${evil}`);
    const shown = [
      stepOutputsText({ outputs, target: '1' }),
      stepOutputsText({ outputs, target: undefined }),
      stepOutputsText({ outputs, target: evil }),
    ].join('\n');

    expect(shown).not.toContain('\u0007');
    expect(shown).not.toContain('\u202e');
    expect(shown).not.toContain('\u0000');
    expect(plain(shown)).not.toContain('\u001b');
  });
});
