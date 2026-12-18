// @vitest-environment jsdom
import { createElement, type ReactNode } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { componentIdSchema } from '@sheavly/protocol/view/view.validator';
import type { ViewComponentOf } from '@sheavly/protocol/view/view.types';
import type { ActionState } from '@sheavly/ui-runtime/action/action.types';
import type { RenderContext } from '@sheavly/ui-runtime/catalogue/catalogue.types';
import { Button } from '../button.component.js';
import { Choice } from '../choice.component.js';
import { Confirm } from '../confirm.component.js';
import { Form } from '../form.component.js';
import { Table } from '../table.component.js';

type Held = { state: ActionState };

/** What the action of the component being drawn says, which a test sets before it draws. */
const held: Held = vi.hoisted(() => ({ state: { status: 'idle', fieldErrors: {} } }));

vi.mock('@sheavly/ui-react/action/action.helper', () => ({
  useAction: () => ({ state: held.state, dispatch: vi.fn(), confirm: vi.fn() }),
}));

vi.mock('@sheavly/ui-react/local/local.helper', () => ({
  useLocal: () => ({
    local: { kind: 'none' },
    fill: vi.fn(),
    select: vi.fn(),
    setOpen: vi.fn(),
    sortBy: vi.fn(),
    reset: vi.fn(),
  }),
}));

const context: RenderContext<ReactNode> = { widthClass: 'medium', render: () => null };
const goButton: ViewComponentOf<'button'> = {
  type: 'button',
  id: componentIdSchema.parse('go'),
  label: 'Go',
  action: { name: 'save' },
};

const renameForm: ViewComponentOf<'form'> = {
  type: 'form',
  id: componentIdSchema.parse('rename'),
  fields: [{ name: 'title', label: 'Title', kind: 'text' }],
  submit: { label: 'Save', action: { name: 'save' } },
  cancel: { label: 'Back' },
};

const pickOne: ViewComponentOf<'choice'> = {
  type: 'choice',
  id: componentIdSchema.parse('pick'),
  options: [{ value: 'a', label: 'A' }],
  action: { name: 'save' },
};

const askRemove: ViewComponentOf<'confirm'> = {
  type: 'confirm',
  id: componentIdSchema.parse('ask'),
  title: 'Sure?',
  message: 'It cannot be undone',
  confirmLabel: 'Yes',
  tone: 'warning',
  child: goButton,
};

const filesTable: ViewComponentOf<'table'> = {
  type: 'table',
  id: componentIdSchema.parse('files'),
  columns: [{ key: 'name', label: 'Name', sortable: true }],
  rows: [{ id: componentIdSchema.parse('r1'), cells: { name: 'a.txt' } }],
  paging: { next: { name: 'more' }, prev: { name: 'less' } },
};

afterEach(cleanup);

describe('a table in flight cannot be sorted or turned again', () => {
  it('disables the sort buttons and both page buttons while its action is pending', () => {
    held.state = { status: 'pending', fieldErrors: {} };
    render(createElement(Table, { component: filesTable, context }));

    expect(screen.getByRole('button', { name: 'Name' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('button', { name: 'Next' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('button', { name: 'Previous' }).hasAttribute('disabled')).toBe(true);
  });

  it('draws the failure of a table once, after its page buttons', () => {
    held.state = { status: 'error', error: 'action failed', fieldErrors: {} };
    render(createElement(Table, { component: filesTable, context }));

    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByRole('alert').previousElementSibling?.className).toBe('sw-table-pager');
  });
});

describe('a choice and a confirm in flight cannot be pressed again', () => {
  it('disables the Send button of a choice and marks it busy while its action is pending', () => {
    held.state = { status: 'pending', fieldErrors: {} };
    render(createElement(Choice, { component: pickOne, context }));

    const send = screen.getByRole('button', { name: 'Send' });

    expect(send.hasAttribute('disabled')).toBe(true);
    expect(send.getAttribute('aria-busy')).toBe('true');
  });

  it('disables both buttons of a confirm while the action it gates is pending', () => {
    held.state = { status: 'pending', fieldErrors: {} };
    render(createElement(Confirm, { component: askRemove, context }));

    expect(screen.getByRole('button', { name: 'Yes' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('button', { name: 'Cancel' }).hasAttribute('disabled')).toBe(true);
  });

  it('says the failure of a choice as an alert after its options', () => {
    held.state = { status: 'error', error: 'select at least 1', fieldErrors: {} };
    render(createElement(Choice, { component: pickOne, context }));

    expect(screen.getByRole('alert').textContent).toBe('select at least 1');
  });
});

describe('a component whose action is in flight is disabled and busy, and one that failed says so', () => {
  it('disables a button and marks it busy while its action is pending', () => {
    held.state = { status: 'pending', fieldErrors: {} };
    render(createElement(Button, { component: goButton, context }));

    const control = screen.getByRole('button', { name: 'Go' });

    expect(control.hasAttribute('disabled')).toBe(true);
    expect(control.getAttribute('aria-busy')).toBe('true');
  });

  it('disables the buttons of a form and marks the form busy while its action is pending', () => {
    held.state = { status: 'pending', fieldErrors: {} };
    render(createElement(Form, { component: renameForm, context }));

    expect(screen.getByRole('button', { name: 'Save' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('button', { name: 'Back' }).hasAttribute('disabled')).toBe(true);
    expect(document.querySelector('form')?.getAttribute('aria-busy')).toBe('true');
  });

  it('draws the message of a form after its fields and the message of a field beside its field', () => {
    held.state = {
      status: 'error',
      error: 'invalid input',
      fieldErrors: { title: 'required' },
    };
    render(createElement(Form, { component: renameForm, context }));

    const field = document.querySelector('[data-field-error="title"]');

    expect(field?.textContent).toBe('required');
    expect(screen.getByRole('alert').textContent).toBe('invalid input');
    expect(screen.getByLabelText('Title').getAttribute('aria-describedby')).toBe(field?.id);
  });

  it('draws what a failed button says as an alert beside it, not inside it', () => {
    held.state = { status: 'error', error: 'action not available', fieldErrors: {} };
    render(createElement(Button, { component: goButton, context }));

    expect(screen.getByRole('alert').textContent).toBe('action not available');
    expect(screen.getByRole('button').contains(screen.getByRole('alert'))).toBe(false);
  });
});
