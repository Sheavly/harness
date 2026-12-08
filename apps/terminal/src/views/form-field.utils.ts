import type { ViewField } from '@sheavly/protocol/view/view.types';
import type { SafeText } from '../render/terminal-text.types.js';
import { terminalBlock, terminalLine } from './safe-lines.utils.js';
import { limitChars } from './view-bounds.utils.js';
import {
  FIELD_EMPTY_VALUE,
  FIELD_HINT_SEPARATOR,
  FIELD_PLACEHOLDER_OPEN,
  TOGGLE_BOXES,
} from './views.constants.js';

type TextField = Extract<ViewField, { kind: 'text' }>;
type NumberField = Extract<ViewField, { kind: 'number' }>;

/** The kind of a field by its words, so it reads without any styling: `multiline text` for a text that takes lines. */
function kindWords(field: ViewField): string {
  return field.kind === 'text' && field.multiline ? 'multiline text' : field.kind;
}

/** The label of a field and, in brackets, what it is: its kind and `required` where it is. */
export function fieldTitle(field: ViewField): SafeText {
  const required = 'required' in field && field.required ? ', required' : '';

  return terminalBlock(
    `${terminalLine(limitChars({ text: field.label }))} (${kindWords(field)}${required})`,
  );
}

const present = (parts: readonly (string | undefined)[]) =>
  parts.filter((part): part is string => part !== undefined);

const withNumber = (params: { label: string; value: number | undefined }) =>
  params.value === undefined ? undefined : `${params.label} ${params.value}`;

function textHints(field: TextField): string[] {
  return present([
    withNumber({ label: 'min length', value: field.minLength }),
    withNumber({ label: 'max length', value: field.maxLength }),
    field.format === undefined ? undefined : `format ${field.format}`,
    field.pattern === undefined
      ? undefined
      : `pattern: ${terminalLine(limitChars({ text: field.pattern.message }))}`,
  ]);
}

function numberHints(field: NumberField): string[] {
  return present([
    field.integer ? 'whole numbers' : undefined,
    withNumber({ label: 'min', value: field.min }),
    withNumber({ label: 'max', value: field.max }),
    withNumber({ label: 'step', value: field.step }),
  ]);
}

/** What a field asks of its value as one row of words: its limits, its format, its pattern's message; `undefined` when it asks nothing. */
export function fieldHints(field: ViewField): SafeText | undefined {
  const hints = hintsOf(field);

  return hints.length === 0 ? undefined : terminalBlock(hints.join(FIELD_HINT_SEPARATOR));
}

function hintsOf(field: ViewField): string[] {
  switch (field.kind) {
    case 'text':
      return textHints(field);
    case 'number':
      return numberHints(field);
    case 'multiselect':
      return present([
        withNumber({ label: 'choose at least', value: field.minItems }),
        withNumber({ label: 'choose at most', value: field.maxItems }),
      ]);
    case 'toggle':
    case 'select':
      return [];
  }
}

/** The value box of a text or number field: its default in brackets, else its placeholder named as one, else `(empty)`. */
export function valueBox(field: TextField | NumberField): SafeText {
  if (field.default !== undefined) {
    return terminalBlock(`[ ${terminalLine(limitChars({ text: String(field.default) }))} ]`);
  }

  if (field.kind === 'text' && field.placeholder !== undefined) {
    const placeholder = terminalLine(limitChars({ text: field.placeholder }));

    return terminalBlock(`[ ${FIELD_PLACEHOLDER_OPEN}${placeholder}) ]`);
  }

  return terminalBlock(`[ ${FIELD_EMPTY_VALUE} ]`);
}

/** A toggle's box with its words: `[x] on` or `[ ] off`. */
export function toggleBox(field: Extract<ViewField, { kind: 'toggle' }>): SafeText {
  return terminalBlock(field.default === true ? TOGGLE_BOXES.on : TOGGLE_BOXES.off);
}
