import { describe, expect, it } from 'vitest';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import type { LiveSnapshot } from '@sheavly/ui-runtime/live/live.types';
import { MAX_LOG_LINES_DRAWN } from '../catalogue.constants.js';
import type { LogLine } from '../catalogue.types.js';
import { boundLogLines, inlineLogLines, newestLines } from '../log-lines.utils.js';

const SOURCE = { kind: 'node-output', node: nodeIdSchema.parse('c1') } as const;
const snapshot = (...lines: string[]): LiveSnapshot => ({ status: 'live', lines, version: 1 });
const plain = (index: number): LogLine => ({ runs: `line ${index}`, tone: undefined });

describe('the lines of an inline log are the runs the host made safe, with their tones', () => {
  it('keeps each line’s runs and tone, in order', () => {
    const lines = inlineLogLines({
      type: 'log',
      lines: [{ text: [{ text: 'a' }], tone: 'danger' }, { text: [{ text: 'b' }] }],
    });

    expect(lines).toEqual([
      { runs: [{ text: 'a' }], tone: 'danger' },
      { runs: [{ text: 'b' }], tone: undefined },
    ]);
  });

  it('has no lines when it names none', () => {
    expect(inlineLogLines({ type: 'log', source: SOURCE })).toEqual([]);
  });
});

describe('the lines of a followed source are raw text that goes through sgrToRuns', () => {
  const log = { type: 'log', source: SOURCE } as const;

  it('strips an escape sequence, a control character and a bidi override by default', () => {
    const [line] = boundLogLines({
      log,
      snapshot: snapshot('\u001b[31mred\u001b[0m\u001b]0;pwned\u0007 and\u202e gone'),
    }).lines;
    const text = JSON.stringify(line?.runs);

    expect(text).not.toContain('\u001b');
    expect(text).not.toContain('\u0007');
    expect(text).not.toContain('\u202e');
    expect(text).not.toContain('pwned');
    expect(text).toContain('red');
  });

  it('keeps the styles when the view asks for sgr, and no colour a node chose', () => {
    const [line] = boundLogLines({
      log: { ...log, ansi: 'sgr' },
      snapshot: snapshot('\u001b[1mbold\u001b[0m plain'),
    }).lines;

    expect(line?.runs).toEqual([
      expect.objectContaining({ text: 'bold', strong: true }),
      expect.objectContaining({ text: ' plain' }),
    ]);
  });

  it('draws one line for each line the source has, in order, with no tone of its own', () => {
    const { lines, hidden } = boundLogLines({ log, snapshot: snapshot('one', 'two', 'three') });

    expect(lines.map((line) => line.tone)).toEqual([undefined, undefined, undefined]);
    expect(lines).toHaveLength(3);
    expect(hidden).toBe(0);
  });

  it('draws the newest lines past the cap and converts only those', () => {
    const many = Array.from({ length: MAX_LOG_LINES_DRAWN + 5 }, (_, at) => `line ${at}`);
    const { lines, hidden } = boundLogLines({ log, snapshot: snapshot(...many) });

    expect(hidden).toBe(5);
    expect(lines).toHaveLength(MAX_LOG_LINES_DRAWN);
    expect(JSON.stringify(lines[0]?.runs)).toContain('line 5');
    expect(JSON.stringify(lines.at(-1)?.runs)).toContain(`line ${MAX_LOG_LINES_DRAWN + 4}`);
  });
});

describe('only the newest lines are drawn, and the older ones are counted', () => {
  it('draws all of a log that is within the cap', () => {
    const lines = Array.from({ length: MAX_LOG_LINES_DRAWN }, (_, at) => plain(at));

    expect(newestLines(lines)).toEqual({ lines, hidden: 0 });
  });

  it('keeps the newest of a log past it, and says how many it left out', () => {
    const lines = Array.from({ length: MAX_LOG_LINES_DRAWN + 5 }, (_, at) => plain(at));
    const kept = newestLines(lines);

    expect(kept.hidden).toBe(5);
    expect(kept.lines).toHaveLength(MAX_LOG_LINES_DRAWN);
    expect(kept.lines[0]).toEqual(plain(5));
    expect(kept.lines.at(-1)).toEqual(plain(MAX_LOG_LINES_DRAWN + 4));
  });
});
