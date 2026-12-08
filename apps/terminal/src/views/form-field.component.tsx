import type { ViewField } from '@sheavly/protocol/view/view.types';
import { fieldHints, fieldTitle, toggleBox, valueBox } from './form-field.utils.js';
import { terminalBlock } from './safe-lines.utils.js';
import { limitChars } from './view-bounds.utils.js';
import { ViewOptions } from './view-options.component.js';
import { ViewRow } from './view-row.component.js';
import { FIELD_INDENT_CELLS } from './views.constants.js';

/** What a field shows of its value: a box for text and number, a toggle's box, or the options a select or multiselect offers. */
function Control(props: { field: ViewField }) {
  const { field } = props;

  switch (field.kind) {
    case 'text':
    case 'number':
      return <ViewRow indent={FIELD_INDENT_CELLS} text={valueBox(field)} />;
    case 'toggle':
      return <ViewRow indent={FIELD_INDENT_CELLS} text={toggleBox(field)} />;
    case 'select':
      return (
        <ViewOptions
          options={field.options}
          mode="single"
          chosen={field.default === undefined ? [] : [field.default]}
          indent={FIELD_INDENT_CELLS}
        />
      );
    case 'multiselect':
      return (
        <ViewOptions
          options={field.options}
          mode="multiple"
          chosen={field.default ?? []}
          indent={FIELD_INDENT_CELLS}
        />
      );
  }
}

/**
 * One field of a form, inert: its label with its kind and `required` in words, the control it
 * would be (a value box with the default or the placeholder, a toggle, the options), what it
 * asks of its value as a dim row, and its help text. Every row is escaped and cut to the surface.
 */
export function FormField(props: { field: ViewField }) {
  const { field } = props;
  const hints = fieldHints(field);

  return (
    <>
      <ViewRow text={fieldTitle(field)} bold />
      <Control field={field} />
      {hints !== undefined && <ViewRow indent={FIELD_INDENT_CELLS} text={hints} dim />}
      {field.help !== undefined && field.help !== '' && (
        <ViewRow
          indent={FIELD_INDENT_CELLS}
          text={terminalBlock(limitChars({ text: field.help }))}
          dim
        />
      )}
    </>
  );
}
