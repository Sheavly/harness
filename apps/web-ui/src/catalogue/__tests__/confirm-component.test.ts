// @vitest-environment jsdom
import { screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import {
  action,
  button,
  click,
  fill,
  form,
  reaches,
  stack,
} from '@sheavly/ui-runtime/testing/interaction-build.fake';
import { useActedViews } from '../../testing/use-acted-views.fake.js';

const draw = useActedViews();
const confirmOf = (child: object, more: object = {}) => ({
  type: 'confirm',
  id: 'ask',
  title: 'Sure?',
  message: 'It cannot be undone',
  confirmLabel: 'Yes',
  tone: 'danger',
  child,
  ...more,
});
const remove = { ...button('delete', action('remove', { id: 7 })), style: 'danger' };
const removed = reaches({
  action: 'remove',
  component: 'delete',
  more: { payload: { id: 7 } },
});

describe('a confirm is a group that says what it asks, and what it will do', () => {
  it('is a group named by its title and described by its message, with the tone said in a word', () => {
    draw(stack(confirmOf(remove)));

    const group = screen.getByRole('group', { name: /^danger:\s*Sure\?$/u });
    const message = screen.getByText('It cannot be undone');

    expect(group.getAttribute('aria-describedby')).toBe(message.id);
    expect(group.getAttribute('data-tone')).toBe('danger');
    expect(group.querySelector('[data-component="delete"]')).not.toBeNull();
  });

  it('draws a warning in its own tone and word, and its confirm button as the primary one', () => {
    draw(stack(confirmOf(button('go', action('save')), { tone: 'warning' })));

    const group = screen.getByRole('group', { name: /^warning:\s*Sure\?$/u });

    expect(group.getAttribute('data-tone')).toBe('warning');
    expect(screen.getByRole('button', { name: 'Yes' }).getAttribute('data-style')).toBe('primary');
  });

  it('draws the confirm button of a danger confirm as a danger button, and cancel as plain', () => {
    draw(stack(confirmOf(remove)));

    expect(screen.getByRole('button', { name: 'Yes' }).getAttribute('data-style')).toBe('danger');
    expect(screen.getByRole('button', { name: 'Cancel' }).getAttribute('data-style')).toBe(
      'subtle',
    );
  });

  it('says the label the view gives to cancel, else the protocol’s own word', () => {
    draw(stack(confirmOf(remove, { cancelLabel: 'No' })));

    expect(screen.getByRole('button', { name: 'No' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
  });
});

describe('a confirm sends the action it gates only when it is confirmed', () => {
  it('shows the child’s own button, which the runtime refuses to press', async () => {
    const view = draw(stack(confirmOf(remove)));
    const outcome = await view.interact({ step: click('delete') });

    expect(outcome.refused).toBe('confirm_required');
    expect(view.sent()).toEqual([]);
    expect(screen.getByRole('button', { name: 'delete' }).hasAttribute('disabled')).toBe(false);
  });

  it('sends the child’s action with the confirm button, once for each confirm', async () => {
    const view = draw(stack(confirmOf(remove)));
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: 'Yes' }));

    expect(view.sent()).toEqual([removed]);

    await view.interact({ step: click('delete') });

    expect(view.sent()).toEqual([removed]);
  });

  it('sends what was typed into a form it gates, and nothing before the confirm', async () => {
    const title = { name: 'title', label: 'Title', kind: 'text' };
    const view = draw(stack(confirmOf(form('f', [title], action('save')))));

    await view.interact({ step: fill('f', 'title', 'hello') });

    expect(view.sent()).toEqual([]);

    await userEvent.setup().click(screen.getByRole('button', { name: 'Yes' }));

    expect(view.sent()).toEqual([
      reaches({ action: 'save', component: 'f', more: { values: { title: 'hello' } } }),
    ]);
  });

  it('puts back what was typed into a form it gates when cancelled, and sends nothing', async () => {
    const title = { name: 'title', label: 'Title', kind: 'text', default: 'draft' };
    const view = draw(stack(confirmOf(form('f', [title], action('save')))));

    await view.interact({ step: fill('f', 'title', 'hello') });
    await userEvent.setup().click(screen.getByRole('button', { name: 'Cancel' }));

    expect(screen.getByLabelText<HTMLInputElement>('Title').value).toBe('draft');
    expect(view.sent()).toEqual([]);
  });

  it('says the failure of the gated action once, in the child, and leaves the focus where it was', async () => {
    const view = draw(stack(confirmOf(remove)));
    const yes = screen.getByRole('button', { name: 'Yes' });

    yes.focus();

    const outcome = await view.interact({
      step: { do: 'confirm', component: 'ask' },
      answer: { status: 500 },
    });

    expect(outcome.error).toBe('action failed');
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(document.activeElement).toBe(yes);
  });

  it('draws markup in a title and a message as text', () => {
    draw(
      stack(confirmOf(remove, { title: '<img src=x onerror=1>', message: '<script>1</script>' })),
    );

    expect(document.querySelector('img, script')).toBeNull();
    expect(screen.getByText('<script>1</script>')).toBeTruthy();
  });
});
