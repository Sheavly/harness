import type { ViewField } from '@sheavly/protocol/view/view.types';
import type { DirtyValue } from './local.types.js';

/**
 * What a form shows before anyone types: each field's default, a toggle off and a multiselect with
 * nothing picked when it has none. A text, number or select without a default is empty, which is
 * "not given" and so absent from the values. The same rule as the oracle `simulate` of
 * `@sheavly/ui`, which a test holds this to.
 */
export function initialValues(fields: readonly ViewField[]): Record<string, unknown> {
  const values: Record<string, unknown> = {};

  for (const field of fields) {
    const initial = initialValueOf(field);

    if (initial !== undefined) values[field.name] = initial;
  }

  return values;
}

/** What one field shows before anyone types, or `undefined` when it is empty. */
function initialValueOf(field: ViewField): unknown {
  if (field.default !== undefined) return field.default;

  switch (field.kind) {
    case 'toggle':
      return false;
    case 'multiselect':
      return [];
    default:
      return undefined;
  }
}

/**
 * The values a form shows: its initial ones under what the user edited, for the fields the form
 * still has. A field the user edited keeps what they typed whatever its default became.
 */
export function effectiveValues(params: {
  fields: readonly ViewField[];
  dirty: ReadonlyMap<string, DirtyValue>;
}): Record<string, unknown> {
  const { fields, dirty } = params;
  const values = initialValues(fields);

  for (const field of fields) {
    const edited = dirty.get(field.name);

    if (edited !== undefined) values[field.name] = edited.value;
  }

  return values;
}
