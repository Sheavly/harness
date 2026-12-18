// @vitest-environment jsdom
import { createElement } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Mounted } from '@sheavly/ui-runtime/conformance/conformance.types';
import { drawLiveView } from '../../testing/draw-live-view.fake.js';
import { useDrawnViews } from '../../testing/use-drawn-views.fake.js';
import type { LogViewProps } from '../catalogue.types.js';
import { LogView } from '../log-view.component.js';

const draw = useDrawnViews();
const inlineLog = (extra: Record<string, unknown> = {}) => ({
  type: 'log',
  title: 'Output',
  lines: [{ text: [{ text: 'compiled 12 files' }] }, { text: [{ text: 'done' }] }],
  ...extra,
});
const boundLog = (extra: Record<string, unknown> = {}) => ({
  type: 'log',
  title: 'Build output',
  source: { kind: 'node-output', node: 'c1' },
  ...extra,
});
const lines = () => [...document.querySelectorAll('.sw-log-line')].map((line) => line.textContent);

let live: Mounted | undefined;

afterEach(() => {
  live?.unmount();
  live = undefined;
});

/** Draws a bound log fed by one node, and waits for what the node gave to be read. */
async function follow(params: { root: unknown; chunks: string[]; fail?: boolean }) {
  live = drawLiveView({
    root: params.root,
    sources: [
      {
        kind: 'node-output',
        node: 'c1',
        chunks: params.chunks.map((text) => ({ text })),
        ...(params.fail && { finish: 'fail' as const }),
      },
    ],
  });
  await live.settled?.();
}

describe('an inline log is its title over its lines, in a block a keyboard can scroll', () => {
  it('names the group by the title and draws each line in order', () => {
    draw(inlineLog());

    expect(screen.getByRole('group', { name: 'Output' })).toBeTruthy();
    expect(lines()).toEqual(['compiled 12 files\n', 'done\n']);
  });

  it('is a block that takes the focus, so a long line can be read without a pointer', () => {
    draw(inlineLog());

    const block = document.querySelector('pre') as HTMLElement;

    block.focus();
    expect(block.tabIndex).toBe(0);
    expect(document.activeElement).toBe(block);
  });

  it('is not a live region, which would read out every line: no role log and no status', () => {
    draw(inlineLog());

    expect(screen.queryByRole('log')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('draws a title and a line that are markup as text', () => {
    draw(
      inlineLog({ title: '<b>x</b>', lines: [{ text: [{ text: '<script>alert(1)</script>' }] }] }),
    );

    expect(document.querySelector('script, b')).toBeNull();
    expect(lines()).toEqual(['<script>alert(1)</script>\n']);
  });

  it.each(['info', 'success', 'warning', 'danger'] as const)(
    'says a %s line in a word as well as in a tone',
    (tone) => {
      draw(inlineLog({ lines: [{ text: [{ text: 'x' }], tone }] }));

      const line = document.querySelector('.sw-log-line');

      expect(line?.getAttribute('data-tone')).toBe(tone);
      expect(line?.querySelector('.sw-sr-only')?.textContent).toBe(`${tone}: `);
    },
  );

  it('draws a log with no title as a block alone, with no group to name', () => {
    draw({ type: 'log', lines: [{ text: [{ text: 'a' }] }, { text: [{ text: 'b' }] }] });

    // The frame around every view is a group of its own; the log adds none.
    expect(document.querySelector('.sw-log')?.getAttribute('role')).toBeNull();
    expect(within(screen.getByRole('group')).queryByRole('group')).toBeNull();
    expect(lines()).toHaveLength(2);
  });
});

describe('a bound log follows its node and shows what it gives', () => {
  it('has its status in the page from the first render, before any line arrives', () => {
    live = drawLiveView({
      root: boundLog(),
      sources: [{ kind: 'node-output', node: 'c1', chunks: [] }],
    });

    expect(screen.getByRole('status').textContent).toBe('');
  });

  it('draws the lines of the node in order, and a character cut between chunks whole', async () => {
    await follow({ root: boundLog(), chunks: ['compiling\n', 'tests pas', 'sed\n'] });

    expect(lines()).toEqual(['compiling\n', 'tests passed\n']);
  });

  it('shows only the newest lines when the view names a tail', async () => {
    await follow({ root: boundLog({ tail: 2 }), chunks: ['line 1\nline 2\nline 3\nline 4\n'] });

    expect(lines()).toEqual(['line 3\n', 'line 4\n']);
  });

  it('shows no escape sequence and no override of what node output holds', async () => {
    await follow({
      root: boundLog(),
      chunks: ['\u001b[31mred\u001b[0m text\n', '\u001b]0;pwned\u0007safe\n', 'a\u202e b\n'],
    });

    const text = document.querySelector('pre')?.textContent ?? '';

    expect(text).toContain('red text');
    expect(text).toContain('safe');

    for (const forbidden of ['\u001b', '\u0007', '\u202e', 'pwned']) {
      expect(text).not.toContain(forbidden);
    }
  });

  it('keeps what a node gave when it fails, and says so in its status', async () => {
    await follow({ root: boundLog(), chunks: ['partial output\n'], fail: true });

    expect(lines()).toEqual(['partial output\n']);
    expect(screen.getByRole('status').textContent).toBe('(source failed)');
  });

  it('says nothing in its status while the node does not fail', async () => {
    await follow({ root: boundLog(), chunks: ['ok\n'] });

    expect(screen.getByRole('status').textContent).toBe('');
  });
});

describe('a log that follows keeps its end in view, and never takes the focus', () => {
  const view = (extra: Partial<LogViewProps> = {}): LogViewProps => ({
    title: undefined,
    lines: [{ runs: 'one', tone: undefined }],
    hidden: 0,
    failed: false,
    bound: false,
    follow: true,
    widthClass: 'medium',
    ...extra,
  });
  const more = (count: number): LogViewProps['lines'] =>
    Array.from({ length: count }, (_, at) => ({ runs: `line ${at}`, tone: undefined }));
  const scrolled = new WeakMap<Element, number>();
  let original: PropertyDescriptor | undefined;

  beforeEach(() => {
    original = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop');
    Object.defineProperty(Element.prototype, 'scrollTop', {
      configurable: true,
      get() {
        return scrolled.get(this as Element) ?? 0;
      },
      set(value: number) {
        scrolled.set(this as Element, value);
      },
    });
    Object.defineProperty(Element.prototype, 'scrollHeight', { configurable: true, value: 500 });
    Object.defineProperty(Element.prototype, 'clientHeight', { configurable: true, value: 100 });
  });

  afterEach(() => {
    if (original) Object.defineProperty(Element.prototype, 'scrollTop', original);

    Reflect.deleteProperty(Element.prototype, 'scrollHeight');
    Reflect.deleteProperty(Element.prototype, 'clientHeight');
  });

  /** Where a log ends up when its reader moves to each position in turn and then more lines arrive. */
  const afterReaderMoves = (positions: number[]): number | undefined => {
    const { rerender, container } = render(createElement(LogView, view()));
    const block = container.querySelector('pre')!;

    for (const position of positions) {
      scrolled.set(block, position);
      fireEvent.scroll(block);
    }

    rerender(createElement(LogView, view({ lines: more(3) })));

    return scrolled.get(block);
  };

  it('scrolls to the end as lines arrive while the reader is at the end', () => {
    expect(afterReaderMoves([])).toBe(500);
  });

  it('leaves a reader who scrolled up to read where they are', () => {
    expect(afterReaderMoves([40])).toBe(40);
  });

  it('follows again once the reader is back at the end', () => {
    expect(afterReaderMoves([40, 398])).toBe(500);
  });

  it('does not move at all when the view does not ask it to follow', () => {
    const { rerender, container } = render(createElement(LogView, view({ follow: false })));

    rerender(createElement(LogView, view({ follow: false, lines: more(3) })));

    expect(scrolled.get(container.querySelector('pre') as Element)).toBeUndefined();
  });

  it('never moves the focus, whatever it scrolls', () => {
    const { rerender } = render(
      createElement(
        'div',
        null,
        createElement('button', { id: 'elsewhere' }, 'x'),
        createElement(LogView, view()),
      ),
    );

    document.getElementById('elsewhere')!.focus();
    rerender(
      createElement(
        'div',
        null,
        createElement('button', { id: 'elsewhere' }, 'x'),
        createElement(LogView, view({ lines: more(5) })),
      ),
    );

    expect(document.activeElement).toBe(document.getElementById('elsewhere'));
  });

  it('says how many older lines it left out, as text', () => {
    render(createElement(LogView, view({ hidden: 7 })));

    expect(screen.getByText(/7 earlier lines not shown/u)).toBeTruthy();
  });
});
