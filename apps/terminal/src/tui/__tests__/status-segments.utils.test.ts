import { visibleWidth } from '@earendil-works/pi-tui';
import { stripVTControlCharacters } from 'node:util';
import { describe, expect, it } from 'vitest';
import { usageFigures } from '@sheavly/client/testing/frames.fake';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { createPalette } from '../../theme/palette.utils.js';
import { THEMES } from '../../theme/theme.constants.js';
import { STATUS_PRIORITY } from '../status.constants.js';
import { fitStatus, statusSegments, statusText } from '../status-segments.utils.js';
import type { StatusInfo } from '../tui.types.js';

// 42 calls cost an estimated $0.42.
const usage = usageFigures(42);
const context = { used: 142_500, window: 300_000 };
const busy: StatusInfo = {
  state: 'working',
  model: 'Sol',
  modelEffort: 'high',
  workingBranch: 'main',
  mode: 'ask',
  tasks: 1,
  agents: 1,
  tools: [{ id: callIdSchema.parse('c1'), description: 'Run the tests', startedAt: 8000 }],
  context,
  usage,
};
const idle: StatusInfo = { ...busy, state: 'ready', tools: [] };
const work = { elapsedSeconds: 41, at: 20_000 };
const SIZES = [60, 80, 120];

/** What a screen draws for `info` in `columns`, without colour. */
function drawn(params: { info: StatusInfo; columns: number; working?: boolean }) {
  const { info, columns, working = false } = params;
  const all = statusSegments({ info, icon: '⠹', ...(working && { work }) });
  const { segments, marker } = fitStatus({ segments: all, columns });
  const line = segments.map(({ parts }) => parts.map(({ text }) => text).join('')).join(' · ');

  return { line: `${line}${marker}`, all, segments, dropped: marker !== '' };
}

describe('fitStatus: a busy and an idle line at 60, 80 and 120 columns', () => {
  it.each(SIZES)(
    'keeps a whole line within %i columns, with the state word and the spinner first',
    (columns) => {
      for (const [info, working] of [
        [busy, true],
        [idle, false],
      ] as const) {
        const { line } = drawn({ info, columns, working });

        expect(visibleWidth(line)).toBeLessThanOrEqual(columns);
        expect(line.startsWith(working ? '⠹ working' : '⠹ ready')).toBe(true);
      }
    },
  );

  it('shows everything on a wide enough screen, and no ellipsis', () => {
    const { line, dropped } = drawn({ info: busy, columns: 300, working: true });

    expect(dropped).toBe(false);
    expect(line).toBe(
      '⠹ working · 41s · Ctrl+C to stop · ⏺ Run the tests 12s · Sol · context 142.5k / 300k (48%) · mode: ask · ~$0.4200 · high · 1 task and 1 agent running in background · ⎇ main',
    );
  });

  it.each(SIZES)(
    'says something was dropped with one … at %i columns, and only then',
    (columns) => {
      for (const info of [busy, idle]) {
        const { line, dropped } = drawn({ info, columns, working: info.state === 'working' });

        expect(line.endsWith(' …')).toBe(dropped);
        expect(line.split('…')).toHaveLength(dropped ? 2 : 1);
      }
    },
  );

  const sweep = Array.from({ length: 101 }, (_, at) => at + 20);
  const longs = { model: 'a-very-long-model-name'.repeat(2) };
  const longStep = [
    {
      id: callIdSchema.parse('c2'),
      description: 'Run the whole suite '.repeat(3),
      startedAt: 8000,
    },
  ];

  it.each([
    { name: 'busy, ask', info: busy, working: true },
    { name: 'idle, ask', info: idle, working: false },
    { name: 'busy, allow all', info: { ...busy, mode: 'allow_all' as const }, working: true },
    { name: 'idle, allow all', info: { ...idle, mode: 'allow_all' as const }, working: false },
    { name: 'busy, long model', info: { ...busy, ...longs }, working: true },
    { name: 'busy, long step', info: { ...busy, tools: longStep }, working: true },
  ])('shows a prefix of the order and fits, from 20 to 120 columns: $name', (scene) => {
    const { info, working } = scene;
    const allowAll = info.mode === 'allow_all';

    for (const columns of sweep) {
      const { all, segments, line } = drawn({ info, columns, working });
      // `allow all` is never dropped; the rest must be the head of the order, none skipped.
      const others = all.filter((item) => item.priority !== STATUS_PRIORITY.must || !allowAll);
      const shown = segments.filter((item) => others.includes(item));

      expect(visibleWidth(line)).toBeLessThanOrEqual(columns);
      expect(shown).toEqual(others.slice(0, shown.length));
    }
  });

  it('never shows the cost, the effort or the branch while the mode or the context is missing', () => {
    for (const columns of sweep) {
      const { line } = drawn({ info: busy, columns, working: true });

      if (line.includes('~$') || line.includes('high') || line.includes('⎇')) {
        expect(line).toContain('mode: ask');
        expect(line).toContain('context');
      }
    }
  });

  it('keeps the mode over the cost at 80 columns idle, and the context over the cost', () => {
    const { line } = drawn({ info: idle, columns: 80 });

    expect(line).toContain('context 142.5k');
    expect(line).toContain('mode: ask');
  });

  it.each(SIZES)('never cuts a word of a kept segment at %i columns', (columns) => {
    const { all, segments } = drawn({ info: busy, columns, working: true });
    const texts = all.map(({ parts }) => parts.map(({ text }) => text).join(''));

    for (const kept of segments) {
      expect(texts).toContain(kept.parts.map(({ text }) => text).join(''));
    }
  });

  it('stops at the first segment that does not fit at 80 columns busy: the step and the stop hint stay, the model is last', () => {
    const at80 = drawn({ info: busy, columns: 80, working: true }).line;

    expect(at80).toBe('⠹ working · 41s · Ctrl+C to stop · ⏺ Run the tests 12s · Sol …');
  });

  it('keeps the stop hint over the model at 60 columns on a busy line', () => {
    const at60 = drawn({ info: busy, columns: 60, working: true }).line;

    expect(at60).toBe('⠹ working · 41s · Ctrl+C to stop · ⏺ Run the tests 12s …');
  });

  it('keeps the stop hint, and drops the step, when a long step name would not leave room for both', () => {
    const info = { ...busy, tools: longStep };

    for (const columns of [40, 60]) {
      const { line } = drawn({ info, columns, working: true });

      expect(line).toContain('Ctrl+C to stop');
      expect(line).not.toContain('Run the whole suite');
    }
  });

  it('shows the context fill as its own short segment at 60 columns idle, the cache going with the cost', () => {
    const fresh: StatusInfo = {
      ...idle,
      model: 'Fake scripted',
      context: { used: 4_400, window: 200_000, cached: 0 },
    };
    const at60 = drawn({ info: fresh, columns: 60 }).line;
    const all = drawn({ info: fresh, columns: 300 });

    expect(at60).toBe('⠹ ready · Fake scripted · context 4.4k / 200k (2%) …');
    expect(all.line).toContain('context 4.4k / 200k (2%) · mode: ask · cache 0 · ~$0.4200 · high');
    expect(all.line).not.toContain('(2%) · cache');
  });

  it('keeps a cache figure with no cost in the cost position', () => {
    const { line } = drawn({
      // A call the backend could not price: no cost, but the cache is still known.
      info: {
        ...idle,
        usage: { ...usage, unpricedCalls: 1 },
        context: { used: 10, window: 100, cached: 5 },
      },
      columns: 300,
    });

    expect(line).toContain('mode: ask · cache 5 · high');
  });

  it('keeps the context fill and the mode over the cost on an idle line at 60 columns', () => {
    expect(drawn({ info: idle, columns: 60 }).line).toBe(
      '⠹ ready · Sol · context 142.5k / 300k (48%) · mode: ask …',
    );
  });

  it('ranks the state, the time, the stop hint, the step, the model, the context fill, the mode, the cost, the rest, then the views', () => {
    const order = Object.entries(STATUS_PRIORITY)
      .sort(([, a], [, b]) => a - b)
      .map(([name]) => name);

    expect(order).toEqual([
      'must',
      'elapsed',
      'stopHint',
      'runningTool',
      'model',
      'context',
      'mode',
      'cost',
      'effort',
      'background',
      'branch',
      'flash',
      'view',
    ]);
  });

  it('lists the segments in the order of their priority', () => {
    const { all } = drawn({ info: busy, columns: 300, working: true });
    const priorities = all.map((item) => item.priority);

    expect(priorities).toEqual([...priorities].sort((a, b) => a - b));
  });

  it('keeps the stop hint at 40 columns while a step runs and the usage does not fit', () => {
    const { line } = drawn({ info: { ...busy, tools: [] }, columns: 40, working: true });

    expect(line).toContain('Ctrl+C to stop');
    expect(line).not.toContain('context');
  });

  it.each(SIZES)(
    'keeps the red allow all always visible at %i columns, even on a busy line',
    (columns) => {
      const info: StatusInfo = {
        ...busy,
        mode: 'allow_all',
        model: 'a-very-long-model-name'.repeat(2),
      };
      const { line, segments } = drawn({ info, columns, working: true });

      expect(line).toContain('mode: allow all');
      expect(
        segments.find(({ parts }) => parts.some(({ tone }) => tone === 'danger')),
      ).toBeDefined();
    },
  );

  it('shrinks the state to its icon, then the mode, when the must segments alone are too wide: the line still fits', () => {
    const info: StatusInfo = { ...busy, mode: 'allow_all' };

    expect(drawn({ info, columns: 25, working: true }).line).toBe('⠹ · mode: allow all …');
    expect(drawn({ info, columns: 18, working: true }).line).toBe('⠹ · allow all …');
    expect(drawn({ info, columns: 12, working: true }).line).toBe('allow all …');
    expect(drawn({ info, columns: 10, working: true }).line).toBe('⠹ · ALL! …');
  });

  it('keeps the line in reading order whichever segments stay', () => {
    const { line } = drawn({ info: busy, columns: 80, working: true });

    expect(line.indexOf('working')).toBeLessThan(line.indexOf('41s'));
    expect(line.indexOf('41s')).toBeLessThan(line.indexOf('Ctrl+C to stop'));
    expect(line.indexOf('Ctrl+C to stop')).toBeLessThan(line.indexOf('Run the tests'));
  });

  it('leaves out the stop hint, the time and the tool when nothing is working', () => {
    const { line } = drawn({ info: idle, columns: 300 });

    expect(line).not.toContain('Ctrl+C');
    expect(line).not.toContain('⏺');
  });

  it('says leave, not stop, in a view that cannot act on the conversation', () => {
    const { line } = drawn({ info: { ...busy, mode: 'read-only' }, columns: 300, working: true });

    expect(line).toContain('Ctrl+C to leave');
  });

  it('escapes the model and the branch, which a repository and a provider name', () => {
    const { line } = drawn({
      info: { ...idle, model: 'm\u001b[2J', workingBranch: 'b\u202e' },
      columns: 300,
    });

    expect(line).toContain('m\\u001b[2J');
    expect(line).toContain('b\\u202e');
    expect(line).not.toContain('\u001b');
  });

  it('escapes the effort too: it comes from the backend, whatever its type says', () => {
    const { line } = drawn({
      // The type is a closed set; a backend that sends another word is the case under test.
      info: { ...idle, modelEffort: 'hi\u001b]52;c;QUJD\u0007\u202e' as never },
      columns: 300,
    });

    expect(line).toContain('hi\\u001b]52;c;QUJD\\u0007\\u202e');
    for (const raw of ['\u001b', '\u0007', '\u202e']) expect(line).not.toContain(raw);
  });
});

describe('statusText (the classic line) at a width', () => {
  const plain = (info: StatusInfo, columns: number | undefined) =>
    stripVTControlCharacters(statusText({ info, columns }));

  it.each(SIZES)('fits %i columns and ends with … when it dropped something', (columns) => {
    const line = plain(idle, columns);

    expect(visibleWidth(line)).toBeLessThanOrEqual(columns);
    expect(line.startsWith('● ready')).toBe(true);
    expect(line.endsWith('…') || visibleWidth(line) < columns).toBe(true);
  });

  it('is whole when it is given no width, as before', () => {
    expect(plain(idle, undefined)).toContain('~$0.4200');
    expect(plain(idle, undefined)).not.toContain('…');
  });

  it('draws allow all in the error colour of the theme it is given, and the state in its own', () => {
    const palette = createPalette(THEMES.colorblind);
    const text = statusText({ info: { ...idle, mode: 'allow_all' }, palette, columns: 60 });

    expect(text).toContain('\u001b[33mallow all');
    expect(text).toContain('\u001b[94m● ready');
  });
});
