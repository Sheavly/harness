// @vitest-environment jsdom
import { screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import {
  action,
  button,
  click,
  reaches,
  stack,
} from '@sheavly/ui-runtime/testing/interaction-build.fake';
import { useActedViews } from '../../testing/use-acted-views.fake.js';

const draw = useActedViews();

describe('a button is a native button that sends its action', () => {
  it('is a button of type button named by its label, in the stylesheet word of its style', () => {
    draw(stack({ ...button('go', action('save')), style: 'primary' }));

    const control = screen.getByRole('button', { name: 'go' });

    expect(control.getAttribute('type')).toBe('button');
    expect(control.getAttribute('data-style')).toBe('primary');
    expect(control.tagName).toBe('BUTTON');
  });

  it('draws a button with no style, or a word that is no style, as the default one', () => {
    draw(stack(button('go', action('save'))));

    expect(screen.getByRole('button').getAttribute('data-style')).toBe('default');
  });

  it('sends its action once when it is clicked', async () => {
    const view = draw(stack(button('go', action('save', { keep: 1 }))));

    await view.interact({ step: click('go') });

    expect(view.sent()).toEqual([
      reaches({ action: 'save', component: 'go', more: { payload: { keep: 1 } } }),
    ]);
  });

  it('is pressed by Enter and by Space, as every native button is', async () => {
    const view = draw(stack(button('go', action('save'))));
    const user = userEvent.setup();

    await user.tab();
    await user.keyboard('{Enter}');
    await user.keyboard(' ');

    expect(screen.getByRole('button')).toBe(document.activeElement);
    expect(view.sent()).toHaveLength(2);
  });

  it('marks a danger button for the stylesheet in the danger tone, and still shows its label', () => {
    draw(stack({ ...button('wipe', action('wipe')), style: 'danger' }));

    const control = screen.getByRole('button', { name: 'wipe' });

    expect(control.getAttribute('data-style')).toBe('danger');
    expect(control.getAttribute('data-tone')).toBe('danger');
  });
});

describe('a button shows what its action came to, and nothing a view says', () => {
  it('says the fixed message of a failure in the first alert, and no other text of the answer', async () => {
    const view = draw(stack(button('go', action('save'))));
    const outcome = await view.interact({
      step: click('go'),
      answer: { status: 500, message: 'secret detail' },
    });

    expect(outcome.error).toBe('action failed');
    expect(screen.getAllByRole('alert')[0]?.textContent).toBe('action failed');
    expect(document.body.textContent).not.toContain('secret detail');
  });

  it('shows no alert before anything failed', () => {
    draw(stack(button('go', action('save'))));

    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows nothing extra for a danger button the runtime refuses outside a confirm', async () => {
    const view = draw(stack({ ...button('wipe', action('wipe')), style: 'danger' }));
    const outcome = await view.interact({ step: click('wipe') });

    expect(outcome.refused).toBe('confirm_required');
    expect(view.sent()).toEqual([]);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('a button that is not sending is neither disabled nor busy', () => {
  it('is enabled before the click and once the answer came', async () => {
    const view = draw(stack(button('go', action('save'))));
    const control = screen.getByRole('button');

    expect(control.hasAttribute('disabled')).toBe(false);

    await view.interact({ step: click('go') });

    expect(control.hasAttribute('disabled')).toBe(false);
    expect(control.hasAttribute('aria-busy')).toBe(false);
  });
});
