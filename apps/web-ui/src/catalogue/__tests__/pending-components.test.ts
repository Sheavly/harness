// @vitest-environment jsdom
import { createElement, type ReactNode } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { componentIdSchema } from '@sheavly/protocol/view/view.validator';
import type { ViewComponentOf } from '@sheavly/protocol/view/view.types';
import type { ActionState } from '@sheavly/ui-runtime/action/action.types';
import type { RenderContext } from '@sheavly/ui-runtime/catalogue/catalogue.types';
import { Button } from '../button.component.js';

type Held = { state: ActionState };

/** What the action of the component being drawn says, which a test sets before it draws. */
const held: Held = vi.hoisted(() => ({ state: { status: 'idle', fieldErrors: {} } }));

vi.mock('@sheavly/ui-react/action/action.helper', () => ({
  useAction: () => ({ state: held.state, dispatch: vi.fn(), confirm: vi.fn() }),
}));

const context: RenderContext<ReactNode> = { widthClass: 'medium', render: () => null };
const goButton: ViewComponentOf<'button'> = {
  type: 'button',
  id: componentIdSchema.parse('go'),
  label: 'Go',
  action: { name: 'save' },
};

afterEach(cleanup);

describe('a component whose action is in flight is disabled and busy, and one that failed says so', () => {
  it('disables a button and marks it busy while its action is pending', () => {
    held.state = { status: 'pending', fieldErrors: {} };
    render(createElement(Button, { component: goButton, context }));

    const control = screen.getByRole('button', { name: 'Go' });

    expect(control.hasAttribute('disabled')).toBe(true);
    expect(control.getAttribute('aria-busy')).toBe('true');
  });

  it('draws what a failed button says as an alert beside it, not inside it', () => {
    held.state = { status: 'error', error: 'action not available', fieldErrors: {} };
    render(createElement(Button, { component: goButton, context }));

    expect(screen.getByRole('alert').textContent).toBe('action not available');
    expect(screen.getByRole('button').contains(screen.getByRole('alert'))).toBe(false);
  });
});
