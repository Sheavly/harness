import { safeText } from '@sheavly/protocol/view/view-text-safe.utils';
import type { FormFieldProps } from './catalogue.types.js';
import { FieldControl } from './field-control.component.js';
import { useSlotToken } from './slot-token.helper.js';

/**
 * One field of a form: its label, its control, the help text and the fixed message the runtime
 * refused it with, which stays beside it. The control points at both (`aria-describedby`), so a
 * screen reader reads them when the field takes the focus, and says it is invalid. Every id and
 * name is a token the catalogue derived. A multiselect is a group of checkboxes, so its label is
 * the legend of a fieldset instead of a `label`.
 */
export function FormField(props: FormFieldProps) {
  const { field, value, error, onChange } = props;
  const inputToken = useSlotToken('input');
  const nameToken = useSlotToken('name');
  const helpToken = useSlotToken('help');
  const errorToken = useSlotToken('error');
  const describing = [
    ...(field.help === undefined ? [] : [helpToken]),
    ...(error === undefined ? [] : [errorToken]),
  ];
  const describedBy = describing.length === 0 ? undefined : describing.join(' ');
  const control = (
    <FieldControl
      field={field}
      value={value}
      onChange={onChange}
      inputToken={inputToken}
      nameToken={nameToken}
      describedBy={describedBy}
      invalid={error !== undefined}
    />
  );
  const notes = (
    <>
      {field.help !== undefined && (
        <p id={helpToken} className="sw-field-help">
          {safeText(field.help)}
        </p>
      )}
      {error !== undefined && (
        <p
          id={errorToken}
          className="sw-field-error"
          data-tone="danger"
          data-field-error={field.name}
        >
          {safeText(error)}
        </p>
      )}
    </>
  );

  if (field.kind === 'multiselect') {
    return (
      <fieldset
        className="sw-field"
        {...(describedBy !== undefined && { 'aria-describedby': describedBy })}
        {...(error !== undefined && { 'aria-invalid': true })}
      >
        <legend>{safeText(field.label)}</legend>
        {control}
        {notes}
      </fieldset>
    );
  }

  return (
    <div className="sw-field" data-kind={field.kind}>
      <label htmlFor={inputToken}>{safeText(field.label)}</label>
      {control}
      {notes}
    </div>
  );
}
