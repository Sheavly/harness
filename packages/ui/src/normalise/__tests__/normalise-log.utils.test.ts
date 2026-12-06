import { describe, expect, it } from 'vitest';
import { viewText } from '@sheavly/protocol/view/view-text.utils';
import { componentSchema } from '@sheavly/protocol/view/view-component.validator';
import type { ViewComponent } from '@sheavly/protocol/view/view.types';
import { ui } from '../../builders/builders.utils.js';
import type { AuthoredLogLine } from '../../authoring/authoring.types.js';
import { hasDangerousCharacter } from '../../testing/dangerous-text.fake.js';
import { normaliseView } from '../normalise.utils.js';

const ESC = '\u001b';

/** Lines whose `text` is runs are wire lines, which a raw-line type does not allow an author to write. */
const asLines = (lines: unknown) => lines as AuthoredLogLine[];

function normalisedLog(lines: AuthoredLogLine[], ansi?: 'strip' | 'sgr') {
  const result = normaliseView(ui.stack(ui.log({ lines, ...(ansi ? { ansi } : {}) })));

  if (!result.ok) throw new Error(`refused: ${JSON.stringify(result.issues)}`);

  const [log] = result.view.type === 'stack' ? result.view.children : [];

  if (log?.type !== 'log') throw new Error('no log');

  return log;
}

const runsOf = (text: string, ansi?: 'strip' | 'sgr') =>
  normalisedLog([{ text }], ansi).lines?.[0]?.text;

describe('normaliseView: a raw log line goes through the SGR rule', () => {
  it('reads SGR sequences into tones and emphasis in sgr mode', () => {
    expect(runsOf(`${ESC}[31mred${ESC}[0m plain`, 'sgr')).toEqual([
      { text: 'red', tone: 'danger' },
      { text: ' plain' },
    ]);
    expect(runsOf(`${ESC}[1mB${ESC}[22m ${ESC}[3mi`, 'sgr')).toEqual([
      { text: 'B', strong: true },
      { text: ' ' },
      { text: 'i', em: true },
    ]);
  });

  it('removes the SGR sequences in strip mode, which is the default', () => {
    expect(runsOf(`${ESC}[31mred${ESC}[0m plain`, 'strip')).toEqual([{ text: 'red plain' }]);
    expect(runsOf(`${ESC}[31mred${ESC}[0m plain`)).toEqual([{ text: 'red plain' }]);
  });

  it('consumes `ansi`: it is for a bound source on the wire, so the wire log has none', () => {
    expect('ansi' in normalisedLog([{ text: 'x' }], 'sgr')).toBe(false);
  });

  it('keeps the tone and the time of the raw line on the wire line', () => {
    expect(normalisedLog([{ text: 'x', tone: 'warning', at: 5 }]).lines).toEqual([
      { text: [{ text: 'x' }], tone: 'warning', at: 5 },
    ]);
  });

  it('leaves a log bound to a source as it is, `ansi` included', () => {
    const result = normaliseView(
      ui.stack(ui.log({ source: { kind: 'node-output', node: 'n-1' }, ansi: 'sgr' })),
    );

    expect(result).toMatchObject({
      ok: true,
      view: { children: [{ type: 'log', ansi: 'sgr', source: { kind: 'node-output' } }] },
    });
  });
});

describe('normaliseView: every escape class is gone before the wire', () => {
  const cases: [string, string, string][] = [
    ['an OSC ended by BEL', `a${ESC}]0;title\u0007b`, 'ab'],
    ['an OSC ended by ST', `a${ESC}]8;;http://x${ESC}\\b`, 'ab'],
    ['an unterminated OSC', `a${ESC}]0;never ends`, 'a'],
    ['a CSI that is not an SGR', `a${ESC}[2Jb${ESC}[?25lc`, 'abc'],
    ['a DCS', `a${ESC}Pq#0${ESC}\\b`, 'ab'],
    ['a lone ESC at the end', `a${ESC}`, 'a'],
    ['another escape', `a${ESC}(Bb${ESC}=c`, 'abc'],
    ['C0 controls', 'a\u0000b\u0007c\u0008d\u001fe', 'abcde'],
    ['C1 controls', 'a\u009bb\u0085c\u0090d', 'abcd'],
    ['bidi and invisible controls', 'a\u202eb\u2066c\u200bd\u2060e\u00adf', 'abcdef'],
    ['tag characters', 'a\u{e0041}b', 'ab'],
    ['a carriage return, which discards what came before it', 'abc\rde', 'de'],
    ['a carriage return at the end', 'abc\r', 'abc'],
  ];

  it.each(cases)('%s', (_name, text, expected) => {
    for (const mode of ['strip', 'sgr'] as const) {
      expect(
        runsOf(text, mode)
          ?.map((run) => run.text)
          .join(''),
      ).toBe(expected);
    }
  });

  it('keeps TAB and the zero-width joiner', () => {
    expect(runsOf('a\tb\u200dc')?.[0]?.text).toBe('a\tb\u200dc');
  });

  it('leaves nothing a terminal could act on, in the runs or in the canonical text', () => {
    const hostile = cases.map(([, text]) => ({ text }));
    const log = normalisedLog(hostile, 'sgr');
    const text = viewText(log);

    for (const line of log.lines ?? []) {
      for (const run of line.text) {
        expect(hasDangerousCharacter({ text: run.text })).toBe(false);
      }
    }

    expect(hasDangerousCharacter({ text, allowNewline: true })).toBe(false);
  });
});

describe('normaliseView: a line that is already runs', () => {
  it('is cleaned run by run, keeping its styles, and a run of nothing but escapes goes', () => {
    const result = normaliseView(
      ui.stack(
        ui.log({
          lines: asLines([
            {
              text: [
                { text: `a${ESC}[2Jb`, tone: 'info', strong: true },
                { text: `${ESC}]0;x\u0007` },
                { text: 'c', href: { view: 'run' } },
              ],
            },
          ]),
        }),
      ),
    );

    expect(result).toMatchObject({
      ok: true,
      view: {
        children: [
          {
            lines: [
              {
                text: [
                  { text: 'ab', tone: 'info', strong: true },
                  { text: 'c', href: { view: 'run' } },
                ],
              },
            ],
          },
        ],
      },
    });
  });

  it('may sit among raw lines', () => {
    const result = normaliseView(
      ui.stack(ui.log({ lines: asLines([{ text: 'raw' }, { text: [{ text: 'runs' }] }]) })),
    );

    expect(result).toMatchObject({
      view: { children: [{ lines: [{ text: [{ text: 'raw' }] }, { text: [{ text: 'runs' }] }] }] },
    });
  });
});

describe('normaliseView: lines and runs', () => {
  it('makes one wire line per newline, none after a final one', () => {
    const texts = (text: string) =>
      normalisedLog([{ text }]).lines?.map((line) => line.text.map((run) => run.text).join(''));

    expect(texts('a\nb\n')).toEqual(['a', 'b']);
    expect(texts('a\n\nb')).toEqual(['a', '', 'b']);
    expect(texts('\n')).toEqual(['']);
    expect(texts('')).toEqual(['']);
    expect(texts('a\r\nb\r\n')).toEqual(['a', 'b']);
  });

  it('makes an empty line the empty run list, and keeps the order of lines', () => {
    expect(normalisedLog([{ text: '' }, { text: 'a' }]).lines).toEqual([
      { text: [] },
      { text: [{ text: 'a' }] },
    ]);
  });

  it('splits a line of 4,000 characters into runs of at most 2,000', () => {
    expect(runsOf('x'.repeat(4000))?.map((run) => run.text.length)).toEqual([2000, 2000]);
  });

  it('folds the runs past the field’s cap into the last one, keeping every character', () => {
    const text = `${ESC}[31ma${ESC}[32mb`.repeat(50);
    const runs = runsOf(text, 'sgr') ?? [];

    expect(runs.length).toBeLessThanOrEqual(32);
    expect(runs.map((run) => run.text).join('')).toBe('ab'.repeat(50));
  });

  it('produces lines the wire schema accepts', () => {
    const log = normalisedLog([{ text: `${ESC}[31mx${ESC}[0m`, tone: 'info' }], 'sgr');

    expect(componentSchema.safeParse(log).success).toBe(true);
    expect(JSON.parse(JSON.stringify(log))).toEqual(log satisfies ViewComponent);
  });
});
