import { createElement, Fragment, type ChangeEvent, type ReactNode } from 'react';
import { viewText } from '@sheavly/protocol/view/view-text.utils';
import type { ComponentId, ViewComponentOf, ViewField } from '@sheavly/protocol/view/view.types';
import { useAction } from '@sheavly/ui-react/action/action.helper';
import { useLocal } from '@sheavly/ui-react/local/local.helper';
import type { ReactCatalogueProps } from '@sheavly/ui-react/react-catalogue/react-catalogue.types';
import { minimalReactCatalogue } from '@sheavly/ui-react/testing/minimal-react-catalogue.fake';
import type { ActionState } from '@sheavly/ui-runtime/action/action.types';
import type { Catalogue } from '@sheavly/ui-runtime/catalogue/catalogue.types';
import { defineCatalogue } from '@sheavly/ui-runtime/catalogue/catalogue.utils';
import type { ProbeFlaws, ProbeGesture, ProbeUnsafe } from './dom-mount.types.js';
import { rendered } from './probe-render.fake.js';
import { tokenOf } from './probe-token.fake.js';
import { unsafeRenderers } from './unsafe-probe.fake.js';

/** What an input shows for a value of the form's local state: a string or a number, else nothing. */
function shown(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
}

/**
 * A catalogue of fakes, there to prove the DOM mount before any real component exists: the
 * canonical text of the minimal React catalogue for what only reads, and plain DOM controls for
 * what a user acts on (a button, a form, a choice, a confirm, a table's paging and sort). Each
 * control carries the `data-*` hooks the mount looks for and draws the fixed messages of its action
 * as an alert and a message for each field. `flaws` makes it fail the way an adapter may, so a
 * test can show the mount notices.
 */
export function probeCatalogue(flaws: ProbeFlaws = {}): Catalogue<ReactNode> {
  const press = (gesture: ProbeGesture, send: () => unknown) => () => {
    if (!flaws.ignores?.includes(gesture)) void send();
  };

  const is = (flaw: ProbeUnsafe) => flaws.unsafe === flaw;
  /** An id, a name: a token of the slot, or the view's own string when a flaw says so. */
  const token = (params: { parts: string[]; raw: string; flaw: ProbeUnsafe }) =>
    is(params.flaw) ? params.raw : tokenOf(params.parts);

  function Problems(props: { state: ActionState; owner?: string }): ReactNode {
    const { error, fieldErrors } = props.state;

    if (flaws.hidesErrors) return null;

    return createElement(
      Fragment,
      null,
      error === undefined ? null : createElement('p', { role: 'alert' }, error),
      ...Object.entries(fieldErrors).map(([name, message]) =>
        createElement(
          'span',
          {
            key: name,
            id: tokenOf([props.owner ?? '', name, 'error']),
            'data-field-error': name,
          },
          message,
        ),
      ),
    );
  }

  /** The input of a form field: a token for its id and name, a label for it, the error it points at, and the flaws a form can have. */
  function fieldInput(params: {
    form: ViewComponentOf<'form'>;
    field: ViewField;
    state: ActionState;
    value: string;
    onChange: (event: ChangeEvent<HTMLInputElement>) => void;
  }): ReactNode {
    const { form, field, state, value, onChange } = params;
    const id = is('duplicate-id')
      ? 'v-duplicate'
      : token({ parts: [form.id, field.name], raw: field.name, flaw: 'raw-id' });
    const hasError = state.fieldErrors[field.name] !== undefined && !flaws.hidesErrors;
    const describedBy = is('dangling-reference')
      ? 'v-missing'
      : tokenOf([form.id, field.name, 'error']);
    const kind = field.kind === 'number' ? 'number' : 'text';

    return createElement(
      Fragment,
      { key: field.name },
      createElement('label', { htmlFor: id }, field.label),
      // A hidden input carries a value the user never sees (a tracker, a token): it is its own element, since a user cannot type into it.
      ...(is('hidden-input') ? [createElement('input', { type: 'hidden', value: 'x' })] : []),
      createElement('input', {
        'data-field': field.name,
        type: is('password-input') ? 'password' : kind,
        id,
        name: token({ parts: [form.id, field.name, 'name'], raw: field.name, flaw: 'raw-name' }),
        className: is('raw-class') ? field.name : 'sw-field',
        ...(is('credential-autocomplete') && { autoComplete: 'current-password' }),
        ...(is('pattern-redos') && { pattern: '(a+)+$' }),
        ...((hasError || is('dangling-reference')) && { 'aria-describedby': describedBy }),
        value,
        onChange,
      }),
    );
  }

  function Button(props: ReactCatalogueProps<ViewComponentOf<'button'>>): ReactNode {
    const { component } = props;
    const action = useAction({ id: component.id });

    return createElement(
      'div',
      { 'data-component': component.id },
      createElement(
        'button',
        {
          type: 'button',
          ...(!flaws.omitsPressHook && !flaws.carriesConfirmHook && { 'data-press': '' }),
          ...(flaws.carriesConfirmHook && { 'data-confirm': '' }),
          disabled: action.state.status === 'pending',
          onClick: press('press', () => action.dispatch()),
        },
        viewText(component),
      ),
      createElement(Problems, { state: action.state }),
    );
  }

  function Form(props: ReactCatalogueProps<ViewComponentOf<'form'>>): ReactNode {
    const { component } = props;
    const action = useAction({ id: component.id });
    const { local, fill } = useLocal({ id: component.id });
    const values = local.kind === 'form' ? local.values : {};
    const inputs = component.fields.flatMap((field) => {
      if (field.kind !== 'text' && field.kind !== 'number') return [];

      const onChange = (event: ChangeEvent<HTMLInputElement>) => {
        const { value } = event.target;

        if (!flaws.dropsFill) {
          fill({ field: field.name, value: field.kind === 'number' ? Number(value) : value });
        }
      };

      return [
        fieldInput({
          form: component,
          field,
          state: action.state,
          value: shown(values[field.name]),
          onChange,
        }),
      ];
    });

    return createElement(
      'form',
      {
        'data-component': component.id,
        ...(flaws.unsafe === 'form-action' && { action: '/submit' }),
        onSubmit: (event: { preventDefault: () => void }) => {
          if (!flaws.nativeSubmit) event.preventDefault();
          press('submit', () => action.dispatch())();
        },
      },
      createElement('p', null, viewText(component)),
      ...inputs,
      createElement(
        'button',
        { type: 'submit', disabled: action.state.status === 'pending' },
        component.submit.label,
      ),
      createElement(Problems, { state: action.state, owner: component.id }),
    );
  }

  function Choice(props: ReactCatalogueProps<ViewComponentOf<'choice'>>): ReactNode {
    const { component } = props;
    const action = useAction({ id: component.id });
    const { local, select } = useLocal({ id: component.id });
    const picked = (local.kind === 'choice' ? local.selected : undefined) ?? [];
    const toggled = (value: string): string[] => {
      if (picked.includes(value)) return picked.filter((one) => one !== value);

      return component.multiple === undefined ? [value] : [...picked, value];
    };

    return createElement(
      'div',
      { 'data-component': component.id },
      createElement('p', null, viewText(component)),
      ...component.options.map(({ value, label }) => {
        const id = tokenOf([component.id, 'option', value]);

        return createElement(
          Fragment,
          { key: value },
          createElement('input', {
            type: 'checkbox',
            id,
            name: tokenOf([component.id, 'choice']),
            className: 'sw-option',
            'data-option': value,
            checked: picked.includes(value),
            onChange: () => select(toggled(value)),
          }),
          createElement('label', { htmlFor: id }, label),
        );
      }),
      createElement(
        'button',
        { type: 'button', onClick: press('send', () => action.dispatch()) },
        'Send',
      ),
      createElement(Problems, { state: action.state }),
    );
  }

  function Confirm(props: ReactCatalogueProps<ViewComponentOf<'confirm'>>): ReactNode {
    const { component, children } = props;
    const action = useAction({ id: component.id });

    if (component.alt !== undefined) return viewText(component);

    return createElement(
      'div',
      { 'data-component': component.id },
      createElement('p', null, viewText(component)),
      children,
      createElement(
        'button',
        { type: 'button', 'data-confirm': '', onClick: press('confirm', () => action.confirm()) },
        component.confirmLabel,
      ),
      createElement(Problems, { state: action.state }),
    );
  }

  function TableControls(props: {
    component: ViewComponentOf<'table'>;
    id: ComponentId;
  }): ReactNode {
    const { component, id } = props;
    const action = useAction({ id });
    const sorts = component.columns.flatMap(({ key, sortable }) =>
      sortable
        ? [
            createElement(
              'button',
              {
                key,
                type: 'button',
                'data-sort': key,
                onClick: press('sort', () => action.dispatch({ sortBy: key })),
              },
              '↕',
            ),
          ]
        : [],
    );
    const pages = (['prev', 'next'] as const).map((direction) =>
      createElement(
        'button',
        {
          key: direction,
          type: 'button',
          'data-page': direction,
          onClick: press('page', () => action.dispatch({ page: direction })),
        },
        direction === 'next' ? '→' : '←',
      ),
    );

    return createElement(
      'div',
      { 'data-component': id },
      createElement('p', null, viewText(component)),
      ...sorts,
      ...(component.paging ? pages : []),
      createElement(Problems, { state: action.state }),
    );
  }

  function Table(props: ReactCatalogueProps<ViewComponentOf<'table'>>): ReactNode {
    const { component } = props;

    if (component.id === undefined) return viewText(component);

    return createElement(TableControls, { component, id: component.id });
  }

  return defineCatalogue<ReactNode>({
    ...minimalReactCatalogue(),
    ...unsafeRenderers(flaws),
    button: rendered(Button),
    form: rendered(Form),
    choice: rendered(Choice),
    confirm: rendered(Confirm),
    table: rendered(Table),
  });
}
