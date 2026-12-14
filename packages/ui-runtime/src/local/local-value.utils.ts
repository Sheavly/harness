import { MAX_OPTION_VALUE_CHARS } from '@sheavly/protocol/view/component.constants';
import { MAX_FIELD_TEXT_CHARS } from '@sheavly/protocol/view/field.constants';
import type { ViewField } from '@sheavly/protocol/view/view.types';

/** A cleaned value, or `undefined` for a value this field cannot hold (`null` is a cleared field). */
type Cleaned = { value: unknown } | undefined;

/**
 * The string cut to one character past what a field takes: enough that validation still says it is
 * too long, and a hostile paste cannot make the runtime hold more.
 */
function bounded(params: { text: string; max: number }): string {
  return params.text.slice(0, params.max + 1);
}

function cleanSelection(params: {
  field: Extract<ViewField, { kind: 'multiselect' }>;
  value: unknown;
}) {
  const { field, value } = params;

  const picked = boundedStrings({ value, maxItems: field.options.length + 1 });

  return picked && { value: picked };
}

/**
 * A list of strings, each cut to one character past what an option value takes, or `undefined`
 * for anything else or for a list of more than `maxItems`.
 */
export function boundedStrings(params: { value: unknown; maxItems: number }): string[] | undefined {
  const { value, maxItems } = params;

  if (!Array.isArray(value) || value.length > maxItems) return undefined;

  const items: unknown[] = value;

  if (!items.every((item) => typeof item === 'string')) return undefined;

  return items.map((item) => bounded({ text: item, max: MAX_OPTION_VALUE_CHARS }));
}

/**
 * What the user gave a field, as the runtime keeps it: a text, a number, a toggle, a select's value
 * or a multiselect's list, each bounded, and `null` for a field that was cleared. A value of any
 * other shape (an object, a function, a number for a text) is refused: the values go to an
 * extension, and the runtime holds only what a field can hold. Whether the value satisfies the
 * field's constraints is validation, which happens before anything is sent.
 */
export function cleanValue(params: { field: ViewField; value: unknown }): Cleaned {
  const { field, value } = params;

  if (value === null) return { value: null };

  switch (field.kind) {
    case 'text':
      return typeof value === 'string'
        ? { value: bounded({ text: value, max: MAX_FIELD_TEXT_CHARS }) }
        : undefined;
    case 'number':
      return typeof value === 'number' ? { value } : undefined;
    case 'toggle':
      return typeof value === 'boolean' ? { value } : undefined;
    case 'select':
      return typeof value === 'string'
        ? { value: bounded({ text: value, max: MAX_OPTION_VALUE_CHARS }) }
        : undefined;
    case 'multiselect':
      return cleanSelection({ field, value });
  }
}
