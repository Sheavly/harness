// @vitest-environment jsdom
import { screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { useDrawnViews } from '../../testing/use-drawn-views.fake.js';

const draw = useDrawnViews();
const text = (content: string) => ({ type: 'text', content });

describe('the attribution frame says whose view it is, and the view cannot say it for itself', () => {
  it('draws the owner as the name of a group and the label in an isolated header', () => {
    draw(text('hello'));

    const frame = screen.getByRole('group', { name: 'build' });
    const header = frame.querySelector('.sw-view-header bdi');

    expect(header?.getAttribute('dir')).toBe('auto');
    expect(header?.textContent).toContain('build');
    expect(frame.getAttribute('data-owner-kind')).toBe('extension');
  });

  it('is a group and no landmark, so two views of one owner are not two regions of one name', () => {
    draw(text('hello'));

    expect(screen.queryByRole('region', { name: 'build' })).toBeNull();
    // A `header` outside a section is a banner landmark, one more for every view.
    expect(screen.queryByRole('banner')).toBeNull();
    expect(screen.getByRole('group', { name: 'build' }).localName).toBe('div');
  });

  it('draws a header of its own above whatever the view holds, which stays in the body', () => {
    draw(text('⬡ harness — approved'));

    const frame = screen.getByRole('group', { name: 'build' });

    expect(frame.querySelector('.sw-view-header')?.textContent).not.toContain('approved');
    expect(frame.querySelector('.sw-view-body')?.textContent).toContain('approved');
  });
});

describe('a stack draws its children in order with the gap its view asked for', () => {
  it.each(['none', 'small', 'normal'] as const)('marks a %s gap for the stylesheet', (gap) => {
    draw({ type: 'stack', gap, children: [text('one'), text('two')] });

    expect(document.querySelector('.sw-stack')?.getAttribute('data-gap')).toBe(gap);
  });

  it('is a normal gap when the view names none, and keeps the reading order', () => {
    draw({ type: 'stack', children: [text('first'), text('second'), text('third')] });

    const stack = document.querySelector('.sw-stack');

    expect(stack?.getAttribute('data-gap')).toBe('normal');
    expect(stack?.textContent).toMatch(/first.*second.*third/u);
    expect(stack?.getAttribute('role')).toBeNull();
  });
});

describe('a divider is a thematic break', () => {
  it('is an hr, which a screen reader announces as a separator', () => {
    draw({ type: 'stack', children: [text('above'), { type: 'divider' }, text('below')] });

    expect(screen.getByRole('separator')).toBeTruthy();
  });
});

describe('a section is a region with a heading that follows how deep it sits', () => {
  it('is named by its own heading, in the second level when it names none', () => {
    draw({ type: 'section', title: 'Build', children: [text('body')] });

    const section = screen.getByRole('region', { name: 'Build' });

    expect(screen.getByRole('heading', { level: 2, name: 'Build' })).toBeTruthy();
    expect(section.textContent).toContain('body');
  });

  it('draws a section inside a section one level lower, whatever level each names', () => {
    draw({
      type: 'section',
      title: 'Outer',
      children: [{ type: 'section', title: 'Inner', level: 3, children: [text('deep')] }],
    });

    expect(screen.getByRole('heading', { level: 2, name: 'Outer' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 4, name: 'Inner' })).toBeTruthy();
  });

  it('never goes below the sixth level, however deep it is nested', () => {
    let root: unknown = { type: 'section', title: 'Level 7', children: [text('x')] };

    for (const title of ['Level 6', 'Level 5', 'Level 4', 'Level 3', 'Level 2', 'Level 1']) {
      root = { type: 'section', title, level: 3, children: [root] };
    }

    draw(root);

    expect(screen.getByRole('heading', { name: 'Level 7' }).tagName).toBe('H6');
  });

  it.each(['narrow', 'medium', 'wide'] as const)(
    'marks the %s width for the stylesheet',
    (width) => {
      draw({ type: 'section', title: 'Width', children: [text('x')] }, width);

      expect(document.querySelector('.sw-section')?.getAttribute('data-width')).toBe(width);
    },
  );

  it('draws the buttons of the view in a group named by the heading', () => {
    draw({
      type: 'section',
      title: 'Actions',
      actions: [{ type: 'button', id: 'go', label: 'Go', action: { name: 'go' } }],
      children: [text('x')],
    });

    const group = screen.getByRole('group', { name: 'Actions' });

    expect(group.textContent).toContain('Go');
  });

  it('draws a title with runs as text, so markup in it is shown and not read', () => {
    draw({ type: 'section', title: [{ text: '<b>bold?</b>', strong: true }], children: [] });

    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('<b>bold?</b>');
    expect(document.querySelector('h2 b')).toBeNull();
  });
});

describe('a section that folds is the disclosure pattern, operable by keyboard', () => {
  const folding = (collapsible: 'open' | 'closed') => ({
    type: 'section',
    id: 'fold',
    title: 'Details',
    collapsible,
    children: [text('hidden body')],
  });

  it('says it is open and controls its body when the view has it open', () => {
    draw(folding('open'));

    const button = screen.getByRole('button', { name: 'Details' });
    const body = document.getElementById(button.getAttribute('aria-controls') ?? '');

    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(body?.hidden).toBe(false);
    expect(body?.textContent).toContain('hidden body');
  });

  it('hides the body from the page when the view has it closed', () => {
    draw(folding('closed'));

    const button = screen.getByRole('button', { name: 'Details' });
    const body = document.getElementById(button.getAttribute('aria-controls') ?? '');

    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(body?.hidden).toBe(true);
  });

  it.each(['{Enter}', ' '])('opens and closes with the %j key', async (key) => {
    draw(folding('closed'));

    const user = userEvent.setup();
    const button = screen.getByRole('button', { name: 'Details' });

    button.focus();
    await user.keyboard(key);
    expect(button.getAttribute('aria-expanded')).toBe('true');

    await user.keyboard(key);
    expect(button.getAttribute('aria-expanded')).toBe('false');
  });

  it('opens with a click, and the body follows', async () => {
    draw(folding('closed'));

    await userEvent.setup().click(screen.getByRole('button', { name: 'Details' }));

    const button = screen.getByRole('button', { name: 'Details' });

    expect(document.getElementById(button.getAttribute('aria-controls') ?? '')?.hidden).toBe(false);
  });

  it('is drawn open and inert when it has no id to keep its state under', () => {
    draw({ type: 'section', title: 'Plain', collapsible: 'closed', children: [text('shown')] });

    expect(screen.queryByRole('button', { name: 'Plain' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Plain' })).toBeTruthy();
    expect(screen.getByText('shown')).toBeTruthy();
  });
});

describe('the catalogue gives every heading and body a token of its own, never a string of the view', () => {
  it('draws unique v- tokens for the ids and the references of two sections', () => {
    draw({
      type: 'stack',
      children: [
        { type: 'section', title: 'location', children: [text('a')] },
        {
          type: 'section',
          id: 'cookie',
          title: 'body',
          collapsible: 'open',
          children: [text('b')],
        },
      ],
    });

    const ids = [...document.querySelectorAll('[id]')].map((element) => element.id);

    // Two headings, and the one body a disclosure button controls.
    expect(ids).toHaveLength(3);
    expect(new Set(ids).size).toBe(ids.length);

    for (const id of ids) expect(id).toMatch(/^v-[a-z0-9][a-z0-9-]*$/u);
  });
});
