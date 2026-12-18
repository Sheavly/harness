// @vitest-environment jsdom
import { createElement } from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { ViewField } from '@sheavly/protocol/view/view.types';
import type { DispatchResult } from '@sheavly/ui-runtime/action/action.types';
import {
  action,
  fill,
  form,
  reaches,
  stack,
  submit,
} from '@sheavly/ui-runtime/testing/interaction-build.fake';
import { unsafeMarkupIn } from '../../testing/safe-dom.fake.js';
import { useActedViews } from '../../testing/use-acted-views.fake.js';
import { useFocusFirstInvalid } from '../focus-first-invalid.helper.js';

const draw = useActedViews();
const title = { name: 'title', label: 'Title', kind: 'text', default: 'draft' };
const required = { name: 'who', label: 'Who', kind: 'text', required: true };
const options = [
  { value: 'a', label: 'Alpha' },
  { value: 'b', label: 'Beta' },
];
const choosingFields = [
  { name: 'on', label: 'On', kind: 'toggle' },
  { name: 'one', label: 'One', kind: 'select', options },
  { name: 'many', label: 'Many', kind: 'multiselect', options },
];
const sentValues = (component: string, values: object) =>
  reaches({ action: 'save', component, more: { values } });

describe('a form draws each field with its label, its control and the words that describe it', () => {
  it('names every control by a label whose for is the control, with ids and names that are tokens', () => {
    draw(
      stack(form('f', [title, { name: 'count', label: 'Count', kind: 'number' }], action('save'))),
    );

    const input = screen.getByLabelText('Title');
    const label = document.querySelector(`label[for="${input.id}"]`);

    expect(label?.textContent).toBe('Title');
    expect(input.id).toMatch(/^v-[a-z0-9-]+$/u);
    expect(input.getAttribute('name')).toMatch(/^v-[a-z0-9-]+$/u);
    expect(screen.getByLabelText('Count').getAttribute('type')).toBe('number');
  });

  it('draws a text field of an email or url format as such, and several lines as a textarea', () => {
    draw(
      stack(
        form(
          'f',
          [
            { name: 'mail', label: 'Mail', kind: 'text', format: 'email' },
            { name: 'site', label: 'Site', kind: 'text', format: 'url' },
            { name: 'note', label: 'Note', kind: 'text', multiline: true },
          ],
          action('save'),
        ),
      ),
    );

    expect(screen.getByLabelText('Mail').getAttribute('type')).toBe('email');
    expect(screen.getByLabelText('Site').getAttribute('type')).toBe('url');
    expect(screen.getByLabelText('Note').tagName).toBe('TEXTAREA');
  });

  it('shows the default the view gives, the placeholder it names and the help below the control', () => {
    draw(
      stack(
        form('f', [{ ...title, placeholder: 'a title', help: 'Shown in lists' }], action('save')),
      ),
    );

    const input = screen.getByLabelText('Title');
    const help = screen.getByText('Shown in lists');

    expect((input as HTMLInputElement).value).toBe('draft');
    expect(input.getAttribute('placeholder')).toBe('a title');
    expect(input.getAttribute('aria-describedby')).toBe(help.id);
  });

  it('draws a toggle as a checkbox, a select as a select and a multiselect as a group of checkboxes', () => {
    draw(stack(form('f', choosingFields, action('save'))));

    expect(screen.getByLabelText('On').getAttribute('type')).toBe('checkbox');
    expect(screen.getByLabelText('One').tagName).toBe('SELECT');
    expect(screen.getByRole('group', { name: 'Many' }).querySelectorAll('input')).toHaveLength(2);
  });

  it('draws the title, the description and the buttons, with the form named by its title', () => {
    draw(
      stack({
        ...form('f', [title], action('save')),
        title: 'Rename',
        description: 'Pick a new one',
        cancel: { label: 'Back' },
      }),
    );

    expect(screen.getByRole('form', { name: 'Rename' })).toBeTruthy();
    expect(screen.getByText('Pick a new one')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Send' }).getAttribute('type')).toBe('submit');
    expect(screen.getByRole('button', { name: 'Back' }).getAttribute('type')).toBe('button');
  });

  it('draws a field called constructor empty, and the name of a field is never read through the prototype', () => {
    draw(stack(form('f', [{ name: 'constructor', label: 'Ctor', kind: 'text' }], action('save'))));

    expect(screen.getByLabelText<HTMLInputElement>('Ctor').value).toBe('');
    expect(document.querySelector('[data-field-error]')).toBeNull();
    expect(screen.getByLabelText('Ctor').hasAttribute('aria-invalid')).toBe(false);
  });

  it('leaves every check to the runtime: the browser never validates, and no input has a length limit', () => {
    draw(stack(form('f', [{ ...required, maxLength: 5, minLength: 2 }], action('save'))));

    const input = screen.getByLabelText('Who');

    expect(document.querySelector('form')?.hasAttribute('novalidate')).toBe(true);
    expect(input.hasAttribute('maxlength')).toBe(false);
    expect(input.hasAttribute('minlength')).toBe(false);
    expect(input.getAttribute('autocomplete')).toBe('off');
  });

  it('draws markup in a label as text, never as markup', () => {
    draw(
      stack(
        form('f', [{ name: 'x', label: '<img src=x onerror=1>', kind: 'text' }], action('save')),
      ),
    );

    expect(document.querySelector('img')).toBeNull();
    expect(screen.getByLabelText('<img src=x onerror=1>')).toBeTruthy();
  });
});

describe('a form takes what the user types, and sends what the runtime holds', () => {
  it('keeps what is typed in the field, and sends it with the submit button', async () => {
    const view = draw(stack(form('f', [title], action('save'))));

    await view.interact({ step: fill('f', 'title', 'hello') });

    expect(screen.getByLabelText<HTMLInputElement>('Title').value).toBe('hello');

    await view.interact({ step: submit('f') });

    expect(view.sent()).toEqual([sentValues('f', { title: 'hello' })]);
  });

  it('sends a number, a toggle, a select and a multiselect as the values they are', async () => {
    const count = { name: 'count', label: 'Count', kind: 'number', integer: true };
    const view = draw(stack(form('f', [count, ...choosingFields], action('save'))));
    const user = userEvent.setup();

    await user.type(screen.getByLabelText('Count'), '3');
    await user.click(screen.getByLabelText('On'));
    await user.selectOptions(screen.getByLabelText('One'), 'Beta');
    await user.click(screen.getByLabelText('Beta'));
    await user.click(screen.getByRole('button', { name: 'Send' }));

    expect(view.sent()).toEqual([sentValues('f', { count: 3, on: true, one: 'b', many: ['b'] })]);
  });

  it('puts back what the view says when cancel is pressed', async () => {
    const view = draw(stack({ ...form('f', [title], action('save')), cancel: { label: 'Back' } }));

    await view.interact({ step: fill('f', 'title', 'hello') });
    await userEvent.setup().click(screen.getByRole('button', { name: 'Back' }));

    expect(screen.getByLabelText<HTMLInputElement>('Title').value).toBe('draft');
    expect(view.sent()).toEqual([]);
  });

  it('takes the keys in the order of the fields: each control, then the submit button, then cancel', async () => {
    draw(stack({ ...form('f', [title, required], action('save')), cancel: { label: 'Back' } }));

    const user = userEvent.setup();
    const names: string[] = [];

    for (let step = 0; step < 4; step += 1) {
      await user.tab();
      names.push(
        document.activeElement?.getAttribute('data-field') ??
          document.activeElement?.textContent ??
          '',
      );
    }

    expect(names).toEqual(['title', 'who', 'Send', 'Back']);
  });
});

describe('a form is checked here, and says what is wrong in the runtime’s own words', () => {
  it('sends nothing for a value the runtime refuses, and shows its message beside the field', async () => {
    const view = draw(stack(form('f', [required], action('save'))));

    const outcome = await view.interact({ step: submit('f') });
    const input = screen.getByLabelText('Who');
    const message = document.querySelector('[data-field-error="who"]');

    expect(outcome.refused).toBe('invalid');
    expect(view.sent()).toEqual([]);
    expect(message?.textContent).toBe('required');
    expect(input.getAttribute('aria-describedby')).toBe(message?.id);
    expect(input.getAttribute('aria-invalid')).toBe('true');
  });

  it('moves the focus to the first field that was refused, when the user pressed the submit button', async () => {
    draw(
      stack(
        form('f', [title, required, { ...required, name: 'also', label: 'Also' }], action('save')),
      ),
    );

    await userEvent.setup().click(screen.getByRole('button', { name: 'Send' }));

    expect(document.activeElement).toBe(screen.getByLabelText('Who'));
  });

  it('does not move the focus again when the user edits another field while a message stays', async () => {
    draw(stack(form('f', [title, required], action('save'))));

    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: 'Send' }));
    await user.type(screen.getByLabelText('Title'), 'x');

    expect(document.activeElement).toBe(screen.getByLabelText('Title'));
  });

  it('leaves the focus on the submit button when what the user typed is sent', async () => {
    const view = draw(stack(form('f', [title], action('save'))));
    const send = screen.getByRole('button', { name: 'Send' });

    await userEvent.setup().click(send);

    expect(view.sent()).toHaveLength(1);
    expect(document.activeElement).toBe(send);
  });

  it('shows a refusal of the server in the first alert, and names the fields it names', async () => {
    const view = draw(stack(form('f', [title], action('save'))));
    const outcome = await view.interact({
      step: submit('f'),
      answer: { status: 400, message: 'values.title: Invalid input' },
    });

    expect(outcome.fieldErrors).toEqual({ title: 'invalid input' });
    expect(document.querySelector('[data-field-error="title"]')?.textContent).toBe('invalid input');

    const failed = await view.interact({ step: submit('f'), answer: { status: 500 } });

    expect(failed.error).toBe('action failed');
    expect(screen.getAllByRole('alert')[0]?.textContent).toBe('action failed');
  });

  it('submits with Enter in a text field and never leaves the page', async () => {
    const view = draw(stack(form('f', [title], action('save'))));
    const seen: boolean[] = [];

    const note = (event: Event) => seen.push(event.defaultPrevented);

    window.addEventListener('submit', note);
    await userEvent.setup().type(screen.getByLabelText('Title'), '{Enter}');
    window.removeEventListener('submit', note);

    expect(seen).toEqual([true]);
    expect(view.sent()).toHaveLength(1);
  });
});

describe('a form draws what a view says into attributes only after making it safe', () => {
  it.each([
    ['a bidi override', 'a\u202Eb'],
    ['a zero-width space', 'a\u200Bb'],
    ['an escape sequence', 'a\u001B[31mb'],
    ['a NUL', 'a\u0000b'],
  ])('draws a placeholder with %s without it', (_name, placeholder) => {
    draw(
      stack(
        form(
          'f',
          [
            { ...title, placeholder },
            { name: 'note', label: 'Note', kind: 'text', multiline: true, placeholder },
          ],
          action('save'),
        ),
      ),
    );

    expect(screen.getByLabelText('Title').getAttribute('placeholder')).toBe('ab');
    expect(screen.getByLabelText('Note').getAttribute('placeholder')).toBe('ab');
    expect(unsafeMarkupIn(document.body)).toEqual([]);
  });

  it('draws a select whose option value holds hostile characters safely, and sends the value exactly', async () => {
    const hostile = 'a\u202Eb\u0000"><x';
    const view = draw(
      stack(
        form(
          'f',
          [
            {
              name: 'one',
              label: 'One',
              kind: 'select',
              options: [{ value: hostile, label: 'Odd' }],
            },
          ],
          action('save'),
        ),
      ),
    );

    await userEvent.setup().selectOptions(screen.getByLabelText('One'), 'Odd');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Send' }));

    expect(unsafeMarkupIn(document.body)).toEqual([]);
    expect(view.sent()).toEqual([sentValues('f', { one: hostile })]);
  });

  it('names a refused multiselect invalid on its fieldset, and not before', async () => {
    const many = { name: 'many', label: 'Many', kind: 'multiselect', options, minItems: 1 };

    draw(stack(form('f', [many], action('save'))));

    const group = screen.getByRole('group', { name: 'Many' });

    expect(group.hasAttribute('aria-invalid')).toBe(false);

    await userEvent.setup().click(screen.getByRole('button', { name: 'Send' }));

    expect(group.getAttribute('aria-invalid')).toBe('true');
    expect(group.getAttribute('aria-describedby')).toBe(
      document.querySelector('[data-field-error="many"]')?.id,
    );
  });
});

describe('the focus moves for the refusal it belongs to, and for no later message', () => {
  const fields: ViewField[] = [
    { name: 'a', label: 'A', kind: 'text' },
    { name: 'b', label: 'B', kind: 'text' },
  ];
  const invalid: DispatchResult = { sent: false, reason: 'invalid' };
  const noters: ((result: DispatchResult) => void)[] = [];

  function Probe(props: { errors: Record<string, string> }) {
    const { formRef, noteRefusal } = useFocusFirstInvalid({ fields, errors: props.errors });

    noters[0] = noteRefusal;

    return createElement(
      'div',
      null,
      createElement('button', { id: 'elsewhere' }, 'elsewhere'),
      createElement(
        'form',
        { ref: formRef },
        createElement('input', { 'data-field': 'a' }),
        createElement('input', { 'data-field': 'b' }),
      ),
    );
  }

  afterEach(cleanup);

  it('does not move the focus for an error that comes after a refusal that brought none', () => {
    const drawn = render(createElement(Probe, { errors: {} }));
    const elsewhere = document.getElementById('elsewhere');

    elsewhere?.focus();
    act(() => noters[0]?.(invalid));
    drawn.rerender(createElement(Probe, { errors: { a: 'required' } }));

    expect(document.activeElement).toBe(elsewhere);
  });

  it('moves the focus once to the first refused field, and not again for the next message', () => {
    const drawn = render(createElement(Probe, { errors: { b: 'x', a: 'y' } }));

    act(() => noters[0]?.(invalid));

    expect(document.activeElement).toBe(document.querySelector('[data-field="a"]'));

    document.getElementById('elsewhere')?.focus();
    drawn.rerender(createElement(Probe, { errors: { a: 'y', b: 'z' } }));

    expect(document.activeElement).toBe(document.getElementById('elsewhere'));
  });
});
