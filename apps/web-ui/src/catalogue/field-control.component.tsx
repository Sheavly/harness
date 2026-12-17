import type { ChangeEvent } from 'react';
import { safeLabel, safeText } from '@sheavly/protocol/view/view-text-safe.utils';
import type { ViewField } from '@sheavly/protocol/view/view.types';
import type { FieldControlProps } from './catalogue.types.js';
import { numberBoundsOf, textInputTypeOf } from './field-attributes.utils.js';
import { OptionControl } from './option-control.component.js';

type Choosing = Extract<ViewField, { kind: 'select' | 'multiselect' }>;

/** The words every control of a field shares: what it is called, what describes it and whether it is refused. */
function commonAttributes(props: FieldControlProps) {
  const { field, inputToken, nameToken, describedBy, invalid } = props;

  return {
    id: inputToken,
    name: nameToken,
    className: 'sw-field-input',
    autoComplete: 'off',
    'data-field': field.name,
    ...(describedBy !== undefined && { 'aria-describedby': describedBy }),
    ...(invalid && { 'aria-invalid': true }),
  };
}

/** The picked values of a multiselect as the runtime holds them: a list of strings, or none. */
function pickedOf(value: unknown): string[] {
  if (!Array.isArray(value)) return [];

  const items: unknown[] = value;

  return items.filter((item) => typeof item === 'string');
}

function MultiselectControl(props: FieldControlProps & { field: Choosing }) {
  const { field, value, onChange, nameToken } = props;
  const picked = pickedOf(value);

  return (
    <div className="sw-field-group" data-field={field.name}>
      {field.options.map((option) => (
        <OptionControl
          key={option.value}
          kind="checkbox"
          option={option}
          nameToken={nameToken}
          checked={picked.includes(option.value)}
          onChange={() => {
            onChange(
              picked.includes(option.value)
                ? picked.filter((one) => one !== option.value)
                : [...picked, option.value],
            );
          }}
        />
      ))}
    </div>
  );
}

/**
 * A select: each `<option>` carries its place in the list as its value, never the view's own
 * string (any text up to 128 characters), and the change handler turns the place back into the
 * option's real value, so the runtime holds exactly what the view wrote.
 */
function SelectControl(props: FieldControlProps & { field: Choosing }) {
  const { field, value, onChange } = props;
  const placeOf = field.options.findIndex((option) => option.value === value);

  return (
    <select
      {...commonAttributes(props)}
      value={placeOf < 0 ? '' : String(placeOf)}
      onChange={(event) => {
        const place = event.target.value === '' ? undefined : Number(event.target.value);

        onChange(place === undefined ? null : (field.options[place]?.value ?? null));
      }}
    >
      <option value="" />
      {field.options.map((option, place) => (
        <option key={option.value} value={String(place)}>
          {safeText(option.label)}
        </option>
      ))}
    </select>
  );
}

/**
 * The control of one field, by its kind: a text input (an email or URL input for those formats, a
 * textarea for several lines), a number input, a checkbox for a toggle, a select, or the checkboxes
 * of a multiselect. Values are the runtime's, so every control is controlled, and the browser
 * checks nothing (the form has `noValidate` and no input has a length limit): the runtime's own
 * messages are the only ones the user sees.
 */
export function FieldControl(props: FieldControlProps) {
  const { field, value, onChange } = props;
  const text = typeof value === 'string' ? value : '';

  switch (field.kind) {
    case 'text': {
      const change = (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        onChange(event.target.value);
      };
      const placeholder =
        field.placeholder === undefined ? {} : { placeholder: safeLabel(field.placeholder) };

      if (field.multiline === true) {
        return (
          <textarea {...commonAttributes(props)} {...placeholder} value={text} onChange={change} />
        );
      }

      return (
        <input
          {...commonAttributes(props)}
          {...placeholder}
          type={textInputTypeOf(field)}
          value={text}
          onChange={change}
        />
      );
    }

    case 'number':
      return (
        <input
          {...commonAttributes(props)}
          {...numberBoundsOf(field)}
          type="number"
          value={typeof value === 'number' ? String(value) : ''}
          onChange={(event) => {
            onChange(event.target.value === '' ? null : Number(event.target.value));
          }}
        />
      );
    case 'toggle':
      return (
        <input
          {...commonAttributes(props)}
          type="checkbox"
          checked={value === true}
          onChange={(event) => {
            onChange(event.target.checked);
          }}
        />
      );
    case 'select':
      return <SelectControl {...props} field={field} />;
    case 'multiselect':
      return <MultiselectControl {...props} field={field} />;
  }
}
