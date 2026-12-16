import { createElement, Fragment, type ChangeEvent, type ReactNode } from 'react';
import { viewText } from '@sheavly/protocol/view/view-text.utils';
import type { ComponentId, ViewComponentOf } from '@sheavly/protocol/view/view.types';
import { useAction } from '@sheavly/ui-react/action/action.helper';
import { useLocal } from '@sheavly/ui-react/local/local.helper';
import type {
  ReactCatalogueComponent,
  ReactCatalogueProps,
} from '@sheavly/ui-react/react-catalogue/react-catalogue.types';
import { minimalReactCatalogue } from '@sheavly/ui-react/testing/minimal-react-catalogue.fake';
import type { ActionState } from '@sheavly/ui-runtime/action/action.types';
import type { Catalogue, RenderContext } from '@sheavly/ui-runtime/catalogue/catalogue.types';
import { defineCatalogue } from '@sheavly/ui-runtime/catalogue/catalogue.utils';
import type { ProbeFlaws, ProbeGesture } from './dom-mount.types.js';

/** What an input shows for a value of the form's local state: a string or a number, else nothing. */
function shown(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
}

/**
 * A runtime renderer that draws `Entry` as a React element, so React calls it as a component and
 * its hooks run in its own place, not inside the runtime's render pass (`defineReactCatalogue`
 * does the same for a map of components, but takes no renderer of the minimal catalogue).
 */
function rendered<Component>(Entry: ReactCatalogueComponent<Component>) {
  return (params: {
    component: Component;
    children(): ReactNode[];
    context: RenderContext<ReactNode>;
  }): ReactNode =>
    createElement(
      Entry,
      { component: params.component, context: params.context },
      ...params.children(),
    );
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

  function Problems(props: { state: ActionState }): ReactNode {
    const { error, fieldErrors } = props.state;

    if (flaws.hidesErrors) return null;

    return createElement(
      Fragment,
      null,
      error === undefined ? null : createElement('p', { role: 'alert' }, error),
      ...Object.entries(fieldErrors).map(([name, message]) =>
        createElement('span', { key: name, 'data-field-error': name }, message),
      ),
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
        createElement('input', {
          key: field.name,
          'data-field': field.name,
          type: field.kind === 'number' ? 'number' : 'text',
          value: shown(values[field.name]),
          onChange,
        }),
      ];
    });

    return createElement(
      'form',
      {
        'data-component': component.id,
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
      createElement(Problems, { state: action.state }),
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
      ...component.options.map(({ value }) =>
        createElement('input', {
          key: value,
          type: 'checkbox',
          'data-option': value,
          checked: picked.includes(value),
          onChange: () => select(toggled(value)),
        }),
      ),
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
    button: rendered(Button),
    form: rendered(Form),
    choice: rendered(Choice),
    confirm: rendered(Confirm),
    table: rendered(Table),
  });
}
