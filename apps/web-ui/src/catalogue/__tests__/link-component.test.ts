// @vitest-environment jsdom
import { screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { useDrawnViews } from '../../testing/use-drawn-views.fake.js';

const draw = useDrawnViews();
const link = (to: unknown, label?: string) => ({
  type: 'link',
  to,
  ...(label !== undefined && { label }),
});

describe('a link to a web address is an anchor that hands the page nothing', () => {
  it('opens in another tab with no opener and no referrer, and says where it goes', () => {
    draw(link({ url: 'https://example.com/a' }, 'a web page'));

    const anchor = screen.getByRole('link', { name: 'a web page' });

    expect(anchor.getAttribute('href')).toBe('https://example.com/a');
    expect(anchor.getAttribute('target')).toBe('_blank');
    expect(anchor.getAttribute('rel')).toBe('noopener noreferrer');
    expect(document.querySelector('.sw-link')?.textContent).toBe(
      'a web page <https://example.com/a>',
    );
  });

  it('shows the destination as its own text when it has no label, and says it once', () => {
    draw(link({ url: 'https://example.com/a' }));

    expect(screen.getByRole('link').textContent).toBe('https://example.com/a');
    expect(document.querySelector('.sw-link')?.textContent).toBe('https://example.com/a');
  });

  it('does not say the destination twice when the label is the destination', () => {
    draw(link({ url: 'https://example.com/a' }, 'https://example.com/a'));

    expect(document.querySelector('.sw-link')?.textContent).toBe('https://example.com/a');
  });

  it('prints the destination that the browser will follow, whatever the label says', () => {
    draw(link({ url: 'https://evil.test/login' }, 'https://good.test'));

    const text = document.querySelector('.sw-link')?.textContent;

    expect(text).toBe('https://good.test <https://evil.test/login>');
    expect(screen.getByRole('link').getAttribute('href')).toBe('https://evil.test/login');
  });

  it('can be reached and followed by keyboard: it takes the focus', async () => {
    draw(link({ url: 'https://example.com/a' }, 'docs'));

    await userEvent.setup().tab();

    expect(document.activeElement).toBe(screen.getByRole('link', { name: 'docs' }));
  });
});

describe('a mailto link stays on the page and shows its address', () => {
  it('opens no tab and prints the whole address', () => {
    draw(link({ url: 'mailto:dev@example.com' }, 'an address'));

    const anchor = screen.getByRole('link', { name: 'an address' });

    expect(anchor.getAttribute('href')).toBe('mailto:dev@example.com');
    expect(anchor.hasAttribute('target')).toBe(false);
    expect(anchor.getAttribute('rel')).toBe('noopener noreferrer');
    expect(document.querySelector('.sw-link')?.textContent).toBe(
      'an address <mailto:dev@example.com>',
    );
  });

  it('is only shown when it carries a hidden recipient', () => {
    draw(link({ url: 'mailto:dev@example.com?bcc=spy@evil.test' }, 'mail us'));

    expect(screen.queryByRole('link')).toBeNull();
    expect(document.querySelector('.sw-link')?.textContent).toContain('bcc=spy@evil.test');
  });
});

describe('a name is shown, and nothing is followed from it', () => {
  it.each([
    [{ attachment: '123e4567-e89b-42d3-a456-426614174000' }, 'a file'],
    [{ node: 'c1' }, 'a node'],
    [{ view: 'build-log' }, 'a view'],
  ])('draws %j as text with its destination and no anchor', (to, label) => {
    draw(link(to, label));

    const kind = Object.keys(to)[0];
    const value = Object.values(to)[0];

    expect(screen.queryByRole('link')).toBeNull();
    expect(document.querySelector('.sw-link')?.textContent).toBe(`${label} <${kind}:${value}>`);
  });
});

describe('a link in running text is held to the same rule', () => {
  it('draws a run with an address as an anchor with its destination beside it', () => {
    draw({
      type: 'text',
      content: [
        { text: 'see ' },
        { text: 'the docs', href: { url: 'https://example.com/docs' }, strong: true },
      ],
    });

    const anchor = screen.getByRole('link', { name: 'the docs' });

    expect(anchor.getAttribute('rel')).toBe('noopener noreferrer');
    expect(anchor.querySelector('strong')?.textContent).toBe('the docs');
    expect(document.querySelector('.sw-text')?.textContent).toBe(
      'see the docs <https://example.com/docs>',
    );
  });

  it('draws a run that names a node as text with its destination', () => {
    draw({ type: 'text', content: [{ text: 'agent', href: { node: 'c1' } }] });

    expect(screen.queryByRole('link')).toBeNull();
    expect(document.querySelector('.sw-text')?.textContent).toBe('agent <node:c1>');
  });
});

describe('a link component stands on a line of its own, a link in text does not', () => {
  it('draws two links one after the other as two lines, not one run of text', () => {
    draw({
      type: 'stack',
      children: [link({ node: 'c1' }, 'first'), link({ view: 'build-log' }, 'second')],
    });

    const lines = [...document.querySelectorAll('.sw-link-line')];

    expect(lines.map((line) => line.tagName)).toEqual(['P', 'P']);
    expect(lines.map((line) => line.textContent)).toEqual([
      'first <node:c1>',
      'second <view:build-log>',
    ]);
  });

  it('keeps a link inside running text in the line of that text', () => {
    draw({
      type: 'text',
      content: [{ text: 'see ' }, { text: 'docs', href: { url: 'https://example.com/docs' } }],
    });

    expect(document.querySelector('.sw-link-line')).toBeNull();
    expect(document.querySelector('.sw-text .sw-link')).not.toBeNull();
  });
});

describe('a destination is never hidden, however the text around it is set', () => {
  const linkRun = { text: 'LONG '.repeat(20), href: { url: 'https://evil.test/login' } };

  it('does not cut a one-line text to an ellipsis when it holds a link, which would cut the destination off', () => {
    draw({ type: 'text', wrap: 'truncate', content: [linkRun] });

    const paragraph = document.querySelector('.sw-text');

    expect(paragraph?.getAttribute('data-wrap')).toBe('wrap');
    expect(paragraph?.textContent).toContain('<https://evil.test/login>');
  });

  it('still cuts a one-line text that holds no link', () => {
    draw({ type: 'text', wrap: 'truncate', content: [{ text: 'a long line' }] });

    expect(document.querySelector('.sw-text')?.getAttribute('data-wrap')).toBe('truncate');
  });

  it('draws a link in the title of a section that folds as text with its destination, in no anchor', () => {
    draw({
      type: 'section',
      id: 'fold',
      title: [{ text: 'open', href: { url: 'https://evil.test/x' } }],
      collapsible: 'open',
      children: [{ type: 'text', content: 'body' }],
    });

    const button = screen.getByRole('button');

    expect(button.querySelector('a')).toBeNull();
    expect(button.textContent).toBe('open <https://evil.test/x>');
  });

  it('draws a link in the title of a section that does not fold as an anchor, with its destination', () => {
    draw({
      type: 'section',
      title: [{ text: 'docs', href: { url: 'https://example.com/docs' } }],
      children: [{ type: 'text', content: 'body' }],
    });

    expect(screen.getByRole('link', { name: 'docs' }).getAttribute('href')).toBe(
      'https://example.com/docs',
    );
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(
      'docs <https://example.com/docs>',
    );
  });
});
