import { Box } from 'ink';
import type { ViewComponentOf } from '@sheavly/protocol/view/view.types';
import { FormField } from './form-field.component.js';
import { terminalBlock } from './safe-lines.utils.js';
import { inlineWords } from './view-bounds.utils.js';
import { ViewButtons } from './view-buttons.component.js';
import { ViewRow } from './view-row.component.js';

/**
 * The `form` component, drawn and inert: the title in bold, the description, each field as
 * labelled rows (see `FormField`), then the submit button (`primary`) and the cancel button when
 * there is one. At most the schema's 32 fields are drawn; nothing can be typed into it, and
 * neither action is drawn, only the labels.
 */
export function FormView(props: { component: ViewComponentOf<'form'> }) {
  const { title, description, fields, submit, cancel } = props.component;

  return (
    <Box flexDirection="column">
      {title !== undefined && <ViewRow text={terminalBlock(inlineWords(title))} bold />}
      {description !== undefined && <ViewRow text={terminalBlock(inlineWords(description))} dim />}
      {fields.map((field) => (
        <FormField key={field.name} field={field} />
      ))}
      <ViewButtons
        buttons={[
          { label: submit.label, style: 'primary' },
          ...(cancel === undefined ? [] : [{ label: cancel.label }]),
        ]}
      />
    </Box>
  );
}
