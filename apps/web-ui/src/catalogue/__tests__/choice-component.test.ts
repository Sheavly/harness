// @vitest-environment jsdom
import { screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { defineCatalogue } from '@sheavly/ui-runtime/catalogue/catalogue.utils';
import {
  action,
  options,
  reaches,
  stack,
} from '@sheavly/ui-runtime/testing/interaction-build.fake';
import { partialCatalogue } from '../../testing/partial-catalogue.fake.js';
import { rendered } from '../../testing/probe-render.fake.js';
import { unsafeMarkupIn } from '../../testing/safe-dom.fake.js';
import { useActedViews } from '../../testing/use-acted-views.fake.js';
import { Choice } from '../choice.component.js';

const draw = useActedViews(defineCatalogue({ ...partialCatalogue(), choice: rendered(Choice) }));
const choice = (more: object = {}) => ({
  type: 'choice',
  id: 'pick',
  prompt: 'Pick one',
  options,
  action: action('save'),
  ...more,
});
const sentSelected = (selected: string[]) =>
  reaches({ action: 'save', component: 'pick', more: { values: { selected } } });

describe('a choice is a group of radios, or of checkboxes when several may be picked', () => {
  it('draws one radio for each option in one group, named by the prompt', () => {
    draw(stack(choice()));

    const group = screen.getByRole('group', { name: 'Pick one' });
    const radios = screen.getAllByRole('radio');
    const names = new Set(radios.map((radio) => radio.getAttribute('name')));

    expect(radios).toHaveLength(3);
    expect(group.contains(radios[0] ?? null)).toBe(true);
    expect(names.size).toBe(1);
    expect([...names][0]).toMatch(/^v-[a-z0-9-]+$/u);
    expect(screen.getByLabelText('A')).toBe(radios[0]);
  });

  it('draws a checkbox for each option when the view lets several be picked, with what it asks', () => {
    draw(stack(choice({ multiple: { min: 1, max: 2 } })));

    const hint = screen.getByText('choose at least 1, at most 2');

    expect(screen.getAllByRole('checkbox')).toHaveLength(3);
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.getByRole('group', { name: 'Pick one' }).getAttribute('aria-describedby')).toBe(
      hint.id,
    );
  });

  it('has one button, labelled Send, and a description each option points at', () => {
    draw(
      stack(
        choice({ options: [{ value: 'a', label: 'A', description: 'The first', tone: 'danger' }] }),
      ),
    );

    const description = screen.getByText('The first');

    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(screen.getByRole('button').textContent).toBe('Send');
    expect(screen.getByRole('radio').getAttribute('aria-describedby')).toBe(description.id);
    expect(screen.getByRole('radio').closest('.sw-option')?.getAttribute('data-tone')).toBe(
      'danger',
    );
    expect(screen.getByText('danger:')).toBeTruthy();
  });

  it('draws markup in a prompt, a label and a description as text', () => {
    draw(
      stack(
        choice({
          prompt: '<b>Pick</b>',
          options: [{ value: 'a', label: '<i>A</i>', description: '<u>first</u>' }],
        }),
      ),
    );

    expect(document.querySelector('b, i, u')).toBeNull();
    expect(screen.getByText('<i>A</i>')).toBeTruthy();
  });
});

describe('a choice sends what is picked, and the runtime says what is wrong with it', () => {
  it('moves the pick with the arrow keys of a radio group and sends it with Send', async () => {
    const view = draw(stack(choice()));
    const user = userEvent.setup();

    await user.tab();
    await user.keyboard('{ArrowDown}');

    expect(document.activeElement).toBe(screen.getByLabelText('B'));
    expect(screen.getByLabelText<HTMLInputElement>('B').checked).toBe(true);

    await user.tab();
    await user.keyboard('{Enter}');

    expect(view.sent()).toEqual([sentSelected(['b'])]);
  });

  it('picks and unpicks a checkbox with Space, and keeps the pick in the runtime', async () => {
    draw(stack(choice({ multiple: { max: 2 } })));

    const user = userEvent.setup();

    await user.tab();
    await user.keyboard(' ');

    expect(screen.getByLabelText<HTMLInputElement>('A').checked).toBe(true);

    await user.keyboard(' ');

    expect(screen.getByLabelText<HTMLInputElement>('A').checked).toBe(false);
  });

  it('sends the picks of a choice that takes several, in the order they were made', async () => {
    const view = draw(stack(choice({ multiple: { max: 2 } })));
    const user = userEvent.setup();

    await user.click(screen.getByLabelText('C'));
    await user.click(screen.getByLabelText('A'));
    await user.click(screen.getByRole('button', { name: 'Send' }));

    expect(view.sent()).toEqual([sentSelected(['c', 'a'])]);
  });

  it('sends nothing for a pick that breaks the limits, and says why in the first alert', async () => {
    const view = draw(stack(choice({ multiple: { max: 1 } })));
    const user = userEvent.setup();

    await user.click(screen.getByLabelText('A'));
    await user.click(screen.getByLabelText('B'));
    await user.click(screen.getByRole('button', { name: 'Send' }));

    expect(view.sent()).toEqual([]);
    expect(screen.getAllByRole('alert')[0]?.textContent).toBe('select at most 1');
  });

  it('sends nothing when nothing is picked, and says so', async () => {
    const view = draw(stack(choice()));

    await userEvent.setup().click(screen.getByRole('button', { name: 'Send' }));

    expect(view.sent()).toEqual([]);
    expect(screen.getByRole('alert').textContent).toBe('select at least 1');
  });

  it.each([
    ['radio', {}],
    ['checkbox', { multiple: { max: 2 } }],
  ])(
    'sends an option value with hostile characters exactly as the view wrote it, from a %s',
    async (_kind, more) => {
      const hostile = 'a\u202Eb\u0000\u001B[31m"><x';
      const view = draw(stack(choice({ ...more, options: [{ value: hostile, label: 'Odd' }] })));

      await userEvent.setup().click(screen.getByLabelText('Odd'));
      await userEvent.setup().click(screen.getByRole('button', { name: 'Send' }));

      expect(unsafeMarkupIn(document.body)).toEqual([]);
      expect(view.sent()).toEqual([sentSelected([hostile])]);
    },
  );

  it('keeps a radio picked when it is pressed again: a radio group is emptied by no gesture', async () => {
    draw(stack(choice()));

    const user = userEvent.setup();

    await user.click(screen.getByLabelText('A'));
    await user.click(screen.getByLabelText('A'));

    expect(screen.getByLabelText<HTMLInputElement>('A').checked).toBe(true);
  });
});
