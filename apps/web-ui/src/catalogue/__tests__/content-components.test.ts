// @vitest-environment jsdom
import { createElement } from 'react';
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { ViewComponentOf } from '@sheavly/protocol/view/view.types';
import { useDrawnViews } from '../../testing/use-drawn-views.fake.js';
import { Progress } from '../progress.component.js';

const draw = useDrawnViews();
const text = (content: unknown, extra: Record<string, unknown> = {}) => ({
  type: 'text',
  content,
  ...extra,
});

describe('a list is a list, ordered or not, with one item for each component', () => {
  it('draws an unordered list of items a screen reader counts', () => {
    draw({ type: 'list', items: [text('one'), text('two'), text('three')] });

    const list = screen.getByRole('list');

    expect(list.tagName).toBe('UL');
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['one', 'two', 'three']);
  });

  it('draws an ordered list when the view says so, and the browser numbers it', () => {
    draw({ type: 'list', ordered: true, items: [text('first'), text('second')] });

    expect(screen.getByRole('list').tagName).toBe('OL');
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
  });

  it('holds a list in a list as a list in an item', () => {
    draw({
      type: 'list',
      items: [{ type: 'list', ordered: true, items: [text('inner')] }],
    });

    expect(screen.getAllByRole('list')).toHaveLength(2);
    expect(within(screen.getAllByRole('listitem')[0]!).getByText('inner')).toBeTruthy();
  });
});

describe('text is a paragraph whose every word is text', () => {
  it('draws a string as a paragraph with the defaults of size and wrap', () => {
    draw(text('hello world'));

    const paragraph = screen.getByText('hello world');

    expect(paragraph.tagName).toBe('P');
    expect(paragraph.getAttribute('data-size')).toBe('normal');
    expect(paragraph.getAttribute('data-wrap')).toBe('wrap');
    expect(paragraph.getAttribute('data-tone')).toBe('neutral');
  });

  it.each(['small', 'normal', 'large'] as const)('marks the %s size for the stylesheet', (size) => {
    draw(text('sized', { size }));

    expect(screen.getByText('sized').getAttribute('data-size')).toBe(size);
  });

  it('marks a one-line text to be cut with an ellipsis', () => {
    draw(text('long', { wrap: 'truncate' }));

    expect(screen.getByText('long').getAttribute('data-wrap')).toBe('truncate');
  });

  it.each(['neutral', 'muted', 'accent'] as const)(
    'draws %s as a tone only: it means no more than its text',
    (tone) => {
      draw(text('toned', { tone }));

      const paragraph = screen.getByText('toned');

      expect(paragraph.getAttribute('data-tone')).toBe(tone);
      expect(paragraph.querySelector('.sw-sr-only')).toBeNull();
    },
  );

  it.each(['info', 'success', 'warning', 'danger'] as const)(
    'says %s in a word as well as in a tone, so colour is never the only signal',
    (tone) => {
      draw(text('toned', { tone }));

      const paragraph = document.querySelector('.sw-text');

      expect(paragraph?.getAttribute('data-tone')).toBe(tone);
      expect(paragraph?.querySelector('.sw-sr-only')?.textContent).toBe(`${tone}: `);
    },
  );

  it('draws marks and tones of runs as elements the browser knows, and the text unchanged', () => {
    draw(
      text([
        { text: 'bold', strong: true },
        { text: ' and ' },
        { text: 'emphasised', em: true },
        { text: ' and ' },
        { text: 'code', code: true },
        { text: ' and ' },
        { text: 'warned', tone: 'warning' },
      ]),
    );

    const paragraph = document.querySelector('.sw-text')!;

    expect(paragraph.querySelector('strong')?.textContent).toBe('bold');
    expect(paragraph.querySelector('em')?.textContent).toBe('emphasised');
    expect(paragraph.querySelector('code')?.textContent).toBe('code');
    expect(paragraph.querySelector('span[data-tone="warning"]')?.textContent).toContain('warned');
  });

  it('shows markup as the characters it is made of and never reads it', () => {
    draw(text('<img src=x onerror=alert(1)><script>alert(2)</script>'));

    expect(screen.getByText(/<script>alert\(2\)<\/script>/u)).toBeTruthy();
    expect(document.querySelector('script')).toBeNull();
    expect(document.querySelector('img')).toBeNull();
  });

  it('shows the destination of a link run beside its text', () => {
    draw(text([{ text: 'docs', href: { url: 'https://example.test/docs' } }]));

    expect(document.querySelector('.sw-text')?.textContent).toBe(
      'docs <https://example.test/docs>',
    );
  });

  it('draws nothing for text with nothing in it', () => {
    draw({ type: 'stack', children: [text(''), text([])] });

    expect(document.querySelector('.sw-text')).toBeNull();
  });
});

describe('code is a numbered, scrollable block of lines that are text', () => {
  const lines = (count: number) =>
    Array.from({ length: count }, (_, at) => `line ${at + 1}`).join('\n');

  it('draws each line as text with its number for the stylesheet, from 1', () => {
    draw({ type: 'code', text: 'a\nb\nc' });

    const spans = [...document.querySelectorAll('.sw-code-line')];

    expect(spans.map((span) => span.getAttribute('data-line'))).toEqual(['1', '2', '3']);
    expect(spans.map((span) => span.textContent)).toEqual(['a\n', 'b\n', 'c\n']);
  });

  it('counts from startLine', () => {
    draw({ type: 'code', text: 'a\nb', startLine: 41 });

    expect(
      [...document.querySelectorAll('.sw-code-line')].map((span) => span.getAttribute('data-line')),
    ).toEqual(['41', '42']);
  });

  it('marks the highlighted lines in a mark, by the numbers they are shown with', () => {
    draw({
      type: 'code',
      text: 'a\nb\nc\nd',
      startLine: 10,
      highlight: [{ from: 11, to: 12 }],
    });

    expect([...document.querySelectorAll('mark')].map((mark) => mark.textContent)).toEqual([
      'b',
      'c',
    ]);
  });

  it('is a block a keyboard can scroll', () => {
    draw({ type: 'code', text: 'x'.repeat(500) });

    const block = document.querySelector('pre') as HTMLElement;

    expect(block.tabIndex).toBe(0);
    block.focus();
    expect(document.activeElement).toBe(block);
  });

  it('draws the title as a caption, and writes the language, a view string, nowhere', () => {
    draw({ type: 'code', text: 'let x', language: 'ts', title: 'Example' });

    expect(document.querySelector('figcaption')?.textContent).toBe('Example');
    expect(document.querySelector('code')?.getAttributeNames()).toEqual([]);
  });

  it.each([
    [true, 'wrap'],
    [false, 'scroll'],
    [undefined, 'scroll'],
  ] as const)('is drawn as %s wrapping → %s', (wrap, expected) => {
    draw({ type: 'code', text: 'x', ...(wrap !== undefined && { wrap }) });

    expect(document.querySelector('.sw-code')?.getAttribute('data-wrap')).toBe(expected);
  });

  it('draws no more than 2,000 lines and counts the rest', () => {
    draw({ type: 'code', text: lines(2001) });

    expect(document.querySelectorAll('.sw-code-line')).toHaveLength(2000);
    expect(screen.getByText('1 more lines not shown')).toBeTruthy();
  });

  it('shows code that is markup as characters, and removes an escape sequence', () => {
    draw({ type: 'code', text: '<script>alert(1)</script>\n\u001b[31mred' });

    expect(document.querySelector('script')).toBeNull();
    expect(document.querySelector('pre')?.textContent).toContain('<script>alert(1)</script>');
    expect(document.querySelector('pre')?.textContent).not.toContain('\u001b');
  });

  it('shows where code held in an attachment is, since it is not loaded here', () => {
    draw({ type: 'code', text: { attachment: '11111111-1111-4111-8111-111111111111' } });

    expect(document.querySelector('pre')?.textContent).toContain(
      '[text in attachment:11111111-1111-4111-8111-111111111111]',
    );
  });
});

describe('kv is a description list of labels and values', () => {
  const items = [
    { label: 'Status', value: 'ready' },
    { label: [{ text: 'Owner', strong: true }], value: [{ text: 'build' }] },
  ];

  it('draws each label as a term and each value as its description', () => {
    draw({ type: 'kv', items });

    expect([...document.querySelectorAll('dt')].map((term) => term.textContent)).toEqual([
      'Status',
      'Owner',
    ]);
    expect([...document.querySelectorAll('dd')].map((value) => value.textContent)).toEqual([
      'ready',
      'build',
    ]);
  });

  it.each(['narrow', 'medium', 'wide'] as const)(
    'marks the %s width for the stylesheet',
    (width) => {
      draw({ type: 'kv', items }, width);

      expect(document.querySelector('.sw-kv')?.getAttribute('data-width')).toBe(width);
    },
  );

  it('draws a component as a value through the runtime, a progress here', () => {
    draw({
      type: 'kv',
      items: [{ label: 'Build', value: { type: 'progress', value: 0.5, state: 'running' } }],
    });

    expect(document.querySelector('dd progress')).not.toBeNull();
  });

  it('shows a label that is markup as text', () => {
    draw({ type: 'kv', items: [{ label: '<b>bold</b>', value: '<i>it</i>' }] });

    expect(document.querySelector('dt')?.textContent).toBe('<b>bold</b>');
    expect(document.querySelector('dd b, dt b, dd i')).toBeNull();
  });
});

describe('progress is the native bar with a status that says what it means', () => {
  const bar = () => document.querySelector('progress')!;
  const status = () => screen.getByRole('status').textContent;

  it('draws a fraction as the value of a bar from 0 to 1, and says its percent and state', () => {
    draw({ type: 'progress', value: 0.5, state: 'running', label: 'Build' });

    expect(bar().value).toBe(0.5);
    expect(bar().max).toBe(1);
    expect(status()).toBe('Build 50% (running)');
  });

  it('draws done of total as the fraction it is', () => {
    draw({ type: 'progress', value: { done: 3, total: 4 }, state: 'running' });

    expect(bar().value).toBe(0.75);
    expect(status()).toBe('75% (running)');
  });

  it('draws nothing done when the total is none', () => {
    draw({ type: 'progress', value: { done: 0, total: 0 }, state: 'paused' });

    expect(bar().value).toBe(0);
    expect(status()).toBe('0% (paused)');
  });

  it('rounds the percent down, so nothing reads as done before it is', () => {
    draw({ type: 'progress', value: 0.999, state: 'running' });

    expect(status()).toBe('99% (running)');
  });

  it('is indeterminate when it has no value: a bar with no value and no percent', () => {
    draw({ type: 'progress', state: 'running', label: 'Waiting' });

    expect(bar().hasAttribute('value')).toBe(false);
    expect(status()).toBe('Waiting (running)');
  });

  it('names the bar by its status, which a screen reader announces as a status', () => {
    draw({ type: 'progress', value: 0.2, state: 'running', label: 'Upload' });

    expect(screen.getByRole('progressbar', { name: 'Upload 20% (running)' })).toBe(bar());
  });

  it.each([
    ['running', 'neutral'],
    ['paused', 'warning'],
    ['done', 'success'],
    ['failed', 'danger'],
  ] as const)('draws %s in the %s tone, and says the state in a word besides', (state, tone) => {
    draw({ type: 'progress', value: 1, state });

    expect(document.querySelector('.sw-progress')?.getAttribute('data-tone')).toBe(tone);
    expect(status()).toContain(`(${state})`);
  });

  it('draws a label that is markup as text', () => {
    draw({ type: 'progress', value: 0.1, state: 'running', label: '<b>x</b>' });

    expect(status()).toBe('<b>x</b> 10% (running)');
    expect(document.querySelector('.sw-progress b')).toBeNull();
  });

  it('draws a state that is none of the four as running, in the attributes and in the words', () => {
    const component: ViewComponentOf<'progress'> = { type: 'progress', state: 'running' };

    Object.assign(component, { state: '__proto__', value: 700 });

    const { unmount } = render(
      createElement(Progress, { component, context: { widthClass: 'medium', render: () => null } }),
    );
    const drawnState = document.querySelector('.sw-progress')?.getAttributeNames();

    expect(document.querySelector('.sw-progress')?.getAttribute('data-state')).toBe('running');
    expect(document.querySelector('.sw-progress')?.getAttribute('data-tone')).toBe('neutral');
    expect(drawnState).toEqual(['class', 'data-state', 'data-tone']);
    expect(status()).toBe('100% (running)');
    expect(bar().value).toBe(1);

    unmount();
  });
});
