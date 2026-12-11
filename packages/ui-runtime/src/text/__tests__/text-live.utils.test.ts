import { describe, expect, it } from 'vitest';
import { viewText } from '@sheavly/protocol/view/view-text.utils';
import type { ViewComponent, ViewComponentOf } from '@sheavly/protocol/view/view.types';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import type { LiveReader, LiveSnapshot, LiveStatus } from '../../live/live.types.js';
import { LIVE_FAILED_NOTE } from '../text.constants.js';
import { withLiveLogs } from '../text-live.utils.js';

const source = { kind: 'node-output', node: nodeIdSchema.parse('c1') } as const;

function bound(extra: Partial<ViewComponentOf<'log'>> = {}): ViewComponentOf<'log'> {
  return { type: 'log', title: 'Build', source, ...extra };
}

function readerOf(params: { lines: string[]; status?: LiveStatus }): LiveReader {
  const snapshot: LiveSnapshot = {
    status: params.status ?? 'live',
    lines: params.lines,
    version: 1,
  };

  return { snapshot: () => snapshot };
}

function textOf(component: ViewComponent, live: LiveReader | undefined) {
  return viewText(withLiveLogs({ component, live }));
}

describe('withLiveLogs', () => {
  it('draws a bound log as the lines its reader has, under its title', () => {
    const live = readerOf({ lines: ['compiling', 'done'] });

    expect(textOf(bound(), live)).toBe('Build\ncompiling\ndone');
  });

  it('returns the component itself when there is no reader or no bound log', () => {
    const plain: ViewComponent = { type: 'stack', children: [{ type: 'text', content: 'hi' }] };

    expect(withLiveLogs({ component: bound(), live: undefined })).toEqual(bound());
    expect(withLiveLogs({ component: plain, live: readerOf({ lines: ['x'] }) })).toBe(plain);
  });

  it('leaves a bound log as its canonical text while nothing has been read', () => {
    for (const status of ['idle', 'unavailable', 'live', 'ended'] as const) {
      const live = readerOf({ lines: [], status });

      expect(textOf(bound(), live)).toBe(viewText(bound()));
    }
  });

  it('keeps the lines of an ended source and adds a plain note to a failed one', () => {
    expect(textOf(bound(), readerOf({ lines: ['a'], status: 'ended' }))).toBe('Build\na');
    expect(textOf(bound(), readerOf({ lines: ['a'], status: 'failed' }))).toBe(
      `Build\na\n${LIVE_FAILED_NOTE}`,
    );
    expect(textOf(bound(), readerOf({ lines: [], status: 'failed' }))).toBe(
      `Build\n${LIVE_FAILED_NOTE}`,
    );
  });

  it('finds a bound log inside a stack, a section, a list and nested containers', () => {
    const live = readerOf({ lines: ['out'] });
    const log = bound({ title: 'L' });
    const trees: ViewComponent[] = [
      { type: 'stack', children: [log] },
      { type: 'section', title: 'S', children: [log] },
      { type: 'list', items: [log] },
      { type: 'stack', children: [{ type: 'section', title: 'S', children: [log] }] },
    ];

    for (const tree of trees) {
      expect(
        textOf(tree, live)
          .split('\n')
          .map((line) => line.trim()),
      ).toContain('out');
    }
  });

  it('removes every escape sequence and control character from untrusted lines', () => {
    const hostile = [
      '\u001b[31mred\u001b[0m',
      'osc\u001b]0;pwned\u0007title',
      'move\u001b[2J\u001b[Hup',
      'bell\u0007\u0008back',
      'bidi\u202Eflip',
      'progress 1\rprogress 2',
    ];
    const text = textOf(bound(), readerOf({ lines: hostile }));

    expect(['\u001b', '\u0007', '\u0008', '\u202E'].filter((char) => text.includes(char))).toEqual(
      [],
    );
    expect(text).toContain('red');
    expect(text).toContain('progress 2');
    expect(text).not.toContain('pwned');
  });

  it('draws what a carriage return leaves, as a progress line does: a\\rb is b, and a CRLF line keeps its text', () => {
    const text = textOf(bound(), readerOf({ lines: ['a\rb', 'done\r'] }));

    expect(text.split('\n')).toEqual(['Build', 'b', 'done']);
  });

  it('hands the runs of `sgrToRuns`, not the raw line, to the log it draws', () => {
    const drawn = withLiveLogs({
      component: bound(),
      live: readerOf({ lines: ['a\u001b[31mb\u001b]0;x\u0007c\u202Ed'] }),
    }) as ViewComponentOf<'log'>;
    const runs = drawn.lines?.[0]?.text ?? [];

    expect(runs.map((run) => run.text).join('')).toBe('abcd');
  });

  it('keeps colour as run tones only in sgr mode and drops it by default', () => {
    const live = readerOf({ lines: ['\u001b[31mfail\u001b[0m ok'] });
    const stripped = withLiveLogs({ component: bound(), live }) as ViewComponentOf<'log'>;
    const coloured = withLiveLogs({
      component: bound({ ansi: 'sgr' }),
      live,
    }) as ViewComponentOf<'log'>;

    expect(stripped.lines?.[0]?.text.some((run) => run.tone !== undefined)).toBe(false);
    expect(coloured.lines?.[0]?.text.some((run) => run.tone === 'danger')).toBe(true);
  });

  it('does not carry the source or the colour mode into the log it draws', () => {
    const drawn = withLiveLogs({
      component: bound({ ansi: 'sgr' }),
      live: readerOf({ lines: ['x'] }),
    }) as ViewComponentOf<'log'>;

    expect(drawn.source).toBeUndefined();
    expect(drawn.ansi).toBeUndefined();
  });

  it('asks its reader for the tail the log declares', () => {
    const asked: (number | undefined)[] = [];
    const live: LiveReader = {
      snapshot: (params) => {
        asked.push(params.tail);

        return { status: 'live', lines: ['x'], version: 1 };
      },
    };

    withLiveLogs({ component: bound({ tail: 7 }), live });
    withLiveLogs({ component: bound(), live });

    expect(asked).toEqual([7, undefined]);
  });
});
